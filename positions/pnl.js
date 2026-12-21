/* ── PnL tab — render from unified positions endpoint ────────────────────── */
/* Depende de positions.js: posDataByTab, getSections, sortRows,
   fmtDate, fmtQty, fmtPrice, fmtPL, GROUP_ORDER                            */

let pnlData   = null;
const pnlRowMap     = {};
const hiddenPnlRows = {};  // tabId → Set<rowKey>
const _pnlRendered  = new Set();  // tabIds com PnL já renderizado (DOM presente)
let activePnlTabId  = null;

const SOURCE_LABELS = { bbg: 'BBG', boleta: 'Boleta', d1: 'D-1', jrs: 'JRS gerencial', manual: 'Marretado', marretado: 'Marretado', cds: 'BBG (spread de CDS)' };

// Preços da tabela de PnL em 4 casas (médios + live) — versões locais, NÃO mexem no fmtPrice
// compartilhado (tabela de Posição segue em 2 casas).
const fmtPrice4 = v =>
  v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const fmtPricePct4 = v =>
  v == null ? '—' : (v * 100).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) + '%';

// Rótulo da fonte do preço p/ o hover (title), distinguindo BBG mid vs último preço (PX_LAST)
// vs PU do yield. `kind` = r.price_live_kind, setado pelo backend em TODOS os ramos de
// preço do router (genérico, título, opção de FX, opção de DOL e forward de FX).
// Fonte única — usado no PnL, na tabela de Posição e na Análise de Opções.
const PRICE_KIND_LABELS = {
  mid:         'BBG live — mid (PX_MID)',
  last:        'BBG live — último preço (PX_LAST; ação listada, ou sem mid two-sided)',
  pu:          'PU calculado do yield live (título)',
  // opções de FX/DOL não têm PX_MID: o preço vem do FXOPT_PRICE, e a convenção é
  // escolhida por OVERRIDE da BBG (muda o número, não só a unidade).
  fxopt_perc:  'BBG live — FXOPT_PRICE (overrides: FXOPT_VALUATION_CONVENTION=M, '
             + 'PIPS_PERCENTAGE_SELECTION=PERC) — % da moeda-base, convertido p/ USD',
  fxopt_pips:  'BBG live — FXOPT_PRICE (overrides: FXOPT_VALUATION_CONVENTION=M, '
             + 'PIPS_PERCENTAGE_SELECTION=PIPS, ONSHORE_OFFSHORE=ONSHORE BM&amp;F)',
  fwd_interp:  'BBG live — interpolado na curva de forwards (PX_LAST dos pontos)',
  fwd_spot:    'BBG live — spot do par (PX_LAST; vencimento antes do 1º ponto da curva)',
};
/* ⭐ **CDS: o hover tem de dizer a CONTA, não só a fonte** (23/11/2026). O preço da linha de
   CDS não existe na BBG — ele é DERIVADO (marca do gerencial de D-1 + Δspread × anuidade) e,
   num número que a mesa confere contra a corretora, "BBG" sozinho esconde justamente o que
   precisa ser auditado: qual vértice, qual Δ e qual anuidade entraram. `cds` é o bloco
   `r.cds` do payload; sem ele o rótulo degrada para a fonte seca, como nos demais ramos. */
function priceSrcLabel(src, kind, cds) {
  if (src === 'bbg') return PRICE_KIND_LABELS[kind] || 'BBG live';
  if (src === 'cds' && cds) {
    const d = (cds.spread_bp != null && cds.spread_d1_bp != null)
      ? (cds.spread_bp - cds.spread_d1_bp) : null;
    const n = v => v == null ? '—' : v.toLocaleString('pt-BR',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const partes = [
      `${cds.name || cds.ticker || 'curva de CDS'}`,
      `spread ${n(cds.spread_bp)} bp vs ${n(cds.spread_d1_bp)} de ${cds.asof_d1 || 'D-1'}`
        + (d == null ? '' : ` (${d > 0 ? '+' : ''}${n(d)} bp)`),
      `anuidade ${n(cds.annuity)} anos (SW_EQV_BPV)`,
      `upfront % do nocional, ancorado na marcação do gerencial`,
    ];
    if (cds.price_bbg != null) {
      partes.push(`BBG SW_MARKET_VAL: ${n(cds.price_bbg)}%`
        + (cds.price_bbg_dif == null ? ''
           : ` (${cds.price_bbg_dif > 0 ? '+' : ''}${n(cds.price_bbg_dif)} p.p. daqui)`));
    }
    if (!cds.exato) {
      partes.push(cds.clamp ? '⚠ vencimento FORA da curva — vértice da ponta'
                            : '⚠ vértice INTERPOLADO entre dois tenores');
    }
    return partes.join(' · ');
  }
  return SOURCE_LABELS[src] || '—';
}

// Rótulo da procedência do DELTA (r.option_delta_field), mesmo espírito do preço.
const DELTA_FIELD_LABELS = {
  DELTA_MID:   'BBG live — DELTA_MID (opção listada)',
  DELTA:       'BBG live — DELTA (opção de IBOV)',
  DELTA_FXOPT: 'BBG live — DELTA (overrides: FXOPT_VALUATION_CONVENTION=M, '
             + 'PIPS_PERCENTAGE_SELECTION=PERC)',
  jrs:         'JRS gerencial (fallback do banco — a BBG não devolveu delta)',
};
function deltaSrcLabel(field) { return DELTA_FIELD_LABELS[field] || '—'; }

// HTML do resultado da última busca de PX_SETTLE D0 (persiste entre rerenders;
// limpo no "Atualizar" via resetPnlForTab). NÃO altera fallback/prioridade da tela.
let _pxSettleMsg = '';

/* ── Render PnL for a trader tab (uses data from posDataByTab) ───────────── */
function loadPnlForTab(tabId) {
  const data = posDataByTab[tabId];
  if (!data?.rows) return;
  fxSaldosAttach(tabId);       // pernas/curvas do câmbio por moeda (payload ou 2ª onda)
  if (tabId !== activeTraderTab) return;
  activePnlTabId = tabId;
  pnlData = data;
  // ⭐ A Posição sai primeiro; o PnL ESPERA a 2ª onda (saldo de câmbio por moeda) — pedido da
  // mesa (21/12/2026): mostrar um PnL de câmbio que muda 2 s depois leria como erro de conta.
  if (!data._fxSaldos && typeof _fxSaldosEmVoo === 'function' && _fxSaldosEmVoo(tabId)) {
    const c = document.getElementById(`pnlContainer-${tabId}`);
    if (c) c.innerHTML = '<div class="card no-data">Calculando o PnL — saldo de câmbio por moeda '
      + '(boletas do Sophis + curva de cada moeda contra o dólar)…</div>';
    const dc = document.getElementById(`pnlDetailContainer-${tabId}`);
    if (dc) dc.innerHTML = '';
    _fxSaldoSecao(tabId, null);   // seção "Saldo por moeda" some até a 2ª onda chegar
    _pnlRendered.delete(tabId);
    return;
  }
  buildPnlRowMap(_pnlAllRows(data));   // repoint do rowMap p/ edição (barato)
  // Só renderiza o DOM na 1ª vez; trocar de aba e voltar reusa o que já está montado
  // (preserva linhas de PnL ocultas e o estado colapsado do detalhe).
  if (!_pnlRendered.has(tabId)) {
    renderPnlSections(data, tabId);
    _pnlRendered.add(tabId);
  }
  _syncPnlRestoreBtn();
}

/* Limpa o estado de PnL de uma aba quando seus dados são recarregados (fetch novo). */
function resetPnlForTab(tabId) {
  delete hiddenPnlRows[tabId];
  _pnlRendered.delete(tabId);
  _pxSettleMsg = '';   // resultado da busca de settle é do run anterior → some no Atualizar
}

/* ── Buscar PX_SETTLE do dia (D0) para os ativos com preço BBG ─────────────── */
// SÓ para este botão: aplica o settle D0 como preço efetivo (via priceOverrides, a mesma
// marreta de sempre → top da prioridade), avisando os ativos cujo settle ainda não saiu.
// Não toca no fluxo normal (BBG live → boleta → D-1) das demais linhas.
function _pxSettleCandidates() {
  const rows = (pnlData && pnlData.rows) || [];
  // Alvo: instrumentos de BOLSA cujo ticker BBG é o PRÓPRIO instrument_reference — os que
  // "usamos preço da BBG como fonte". Identificado pelo sufixo do ticker (Comdty/Curncy/
  // Index): futuros DI/dólar/US/índice E opções SOBRE FUTURO (ex.: 'IMBWN6P4 7420 PUT' →
  // ref 'IMBWN6P4 7420 Index'; ouro 'GC..C .. Comdty').
  // IMPORTANTE: NÃO filtra por price_live_source — o botão serve justamente para quando a
  // BBG está sem spread agora (preço caiu no fallback boleta/D-1) mas o SETTLE do dia já saiu.
  // Exclui: FX fwd, SWAP (curva), ações cash/crédito/CDS (Equity/Corp/sem sufixo), e opções
  // de ticker especial DOL/FX/US-equity/IBOV/digital (resolvidas à parte no /reference).
  return rows.filter(r => {
    const ref = r.instrument_reference || '';
    if (!ref || r.is_fx || ref.startsWith('SWAP')) return false;
    if (!/ (Comdty|Curncy|Index)$/.test(ref)) return false;
    if (r.is_option) {
      const sub = r.option_subtype;
      if (sub === 'dol' || sub === 'fx' || sub === 'us_equity' || sub === 'digital') return false;
      if ((r.instrument_name || '').toUpperCase().startsWith('IBOV')) return false;
    }
    return true;
  });
}

/* Linhas de CÂMBIO do botão: forward/NDF com par e vencimento. Lista separada da de
   `PX_SETTLE` porque a Bloomberg não fecha as duas do mesmo jeito — câmbio não tem settle, e
   a marcação de D0 sai da curva de forward refeita com o BDH daquela data (ver a docstring
   de `/api/positions/px-settle`). */
function _fxSettleCandidates() {
  const rows = (pnlData && pnlData.rows) || [];
  return rows.filter(r => r.is_fx && r.maturity
                       && /^[A-Za-z]{3}\/[A-Za-z]{3}$/.test(r.instrument_name || ''));
}

async function fetchPxSettleD0(btn) {
  const cands   = _pxSettleCandidates();
  const fxCands = _fxSettleCandidates();
  if (!cands.length && !fxCands.length) {
    _pxSettleMsg = `<span data-html2canvas-ignore="true" style="font-size:11px;color:var(--text-muted)">Nenhum ativo com preço BBG nesta aba.</span>`;
    rerenderPnlSummary();
    return;
  }
  const tickers = [...new Set(cands.map(r => r.instrument_reference))];
  const fxKey   = r => `${r.instrument_name}|${String(r.maturity).slice(0, 10)}`;
  const fxItems = [...new Set(fxCands.map(fxKey))];
  const refDate = document.getElementById('refDate').value;
  const oldTxt  = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Buscando…';
  // Marreta o preço efetivo de várias linhas → o bloco de PnL é REDESENHADO no fim.
  // Acende só a seção de PnL da aba ativa (a de Posição não muda) — por isso `mark`,
  // e não `on('ref:...')`, que acenderia as duas.
  const _busySec = [`pnl:${activePnlTabId ?? activeTraderTab}`];
  PosBusy.mark(_busySec, true);
  try {
    const params = new URLSearchParams();
    if (refDate) params.set('ref_date', refDate);
    if (tickers.length) params.set('tickers', tickers.join(','));
    if (fxItems.length) params.set('fx', fxItems.join(','));
    const resp = await fetch(`${API_BASE}/api/positions/px-settle?${params}`);
    const data = await resp.json();
    if (!resp.ok || data.error) {
      _pxSettleMsg = `<span data-html2canvas-ignore="true" style="font-size:11px;color:var(--red)">⚠ ${data.error || 'Erro ao buscar settle.'}</span>`;
      rerenderPnlSummary();
      return;
    }
    const settle  = data.settle  || {};
    const missing = data.missing || [];
    const fxPx    = data.fx      || {};
    const fxMiss  = data.fx_missing || [];
    for (const r of cands) {
      const px = settle[r.instrument_reference];
      if (px != null) priceOverrides.set(instKey(r), px);   // vira o preço efetivo (live) no PnL
    }
    // Câmbio: a taxa do FECHAMENTO de D0 entra pela MESMA marreta (`priceOverrides`), então
    // ela sobe no PnL, na tabela de Posição e na "Posição por moeda" de uma vez só.
    for (const r of fxCands) {
      const px = fxPx[fxKey(r)];
      if (px != null) priceOverrides.set(instKey(r), px);
    }
    const appliedN   = tickers.filter(t => settle[t] != null).length;
    const appliedFx  = fxItems.filter(k => fxPx[k] != null).length;
    const parts = [];
    if (tickers.length) parts.push(`✓ settle D0 (${fmtDate(data.ref_date)}) aplicado: ${appliedN} ativo(s)`);
    if (fxItems.length) parts.push(`✓ fechamento D0 do câmbio (BDH): ${appliedFx} linha(s)`);
    if (missing.length) parts.push(`<span style="color:var(--yellow)">⚠ settle do dia ainda não saiu: ${missing.map(t => t.replace(/\s+(Comdty|Curncy|Index|Equity)$/i, '')).join(', ')}</span>`);
    if (fxMiss.length) parts.push(`<span style="color:var(--yellow)">⚠ sem fechamento D0: ${fxMiss.map(k => k.replace('|', ' ')).join(', ')}</span>`);
    const _warn = missing.length || fxMiss.length;
    _pxSettleMsg = `<span data-html2canvas-ignore="true" style="font-size:11px;color:${_warn ? 'var(--text-muted)' : 'var(--green)'}">${parts.join(' · ')}</span>`;
    if (typeof _markTabsDirtyAndRerender === 'function') _markTabsDirtyAndRerender();
    else rerenderPnlSummary();
  } catch (e) {
    _pxSettleMsg = `<span data-html2canvas-ignore="true" style="font-size:11px;color:var(--red)">⚠ Erro de conexão: ${e.message}</span>`;
    rerenderPnlSummary();
  } finally {
    PosBusy.mark(_busySec, false);
    btn.disabled = false;
    btn.textContent = oldTxt;
  }
}

/* ── Formatters específicos do PnL ───────────────────────────────────────── */
// fmtUSD ≡ fmtMoney (positions.js, carregado antes) — alias p/ evitar duplicação.
const fmtUSD = fmtMoney;

const fmtBps = v => {
  if (v == null) return '<span style="color:var(--text-muted)">—</span>';
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (v > 0) return `<span style="color:var(--green)">+${s}</span>`;
  if (v < 0) return `<span style="color:var(--red)">(${s})</span>`;
  return `<span style="color:var(--text-muted)">—</span>`;
};

// `dec` = casas decimais da linha (`qtyDec`, pos-format.js) — 0 em tudo, 1 no CDS, que tem
// quantidade fracionária de verdade (ver o bloco de `fmtQty`). Chamador sem `dec` não muda.
const fmtQtySummary = (v, dec = 0) => {
  if (v == null || v === 0) return '<span style="color:var(--text-muted)">—</span>';
  const s = Math.abs(v).toLocaleString(dec ? 'pt-BR' : 'en-US',
                                       { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return v < 0 ? `(${s})` : s;
};

/* ── Ocultar linhas no resumo ────────────────────────────────────────────── */
function _hiddenPnlForTab(tabId) {
  if (!hiddenPnlRows[tabId]) hiddenPnlRows[tabId] = new Set();
  return hiddenPnlRows[tabId];
}

function _syncPnlRestoreBtn() {
  const btn = document.getElementById('restorePnlBtn');
  if (!btn) return;
  const count = _hiddenPnlForTab(activePnlTabId).size;
  if (count > 0) {
    btn.textContent = `↩ Restaurar PnL ocultas (${count})`;
    btn.style.display = '';
  } else {
    btn.style.display = 'none';
  }
}

function hidePnlRow(key) {
  _hiddenPnlForTab(activePnlTabId).add(key);
  rerenderPnlSummary();
  _syncPnlRestoreBtn();
}

function restorePnlRows() {
  delete hiddenPnlRows[activePnlTabId];
  rerenderPnlSummary();
  _syncPnlRestoreBtn();
}

/* ── Copiar resumo como imagem ───────────────────────────────────────────── */
// Cópia fora da tela do bloco a imprimir. O "⎘ Copiar" tira as 2 últimas colunas (Preço Médio +
// Price Live) de cada tabela; o "⎘ Copy w/ Prices" mantém. Serve a uma tabela só
// (`.section-copy-target`) ou ao bloco por fundo inteiro (`.pnl-fund-split`, usado no envio).
function _pnlImageClone(src, withPrices) {
  const clone = src.cloneNode(true);
  if (!withPrices) {
    for (const row of clone.querySelectorAll('.pnl-summary-table tr')) {
      while (row.children.length > 6) row.removeChild(row.lastElementChild);
    }
  }
  clone.style.cssText = 'position:fixed;top:-9999px;left:-9999px;background:var(--bg-card)';
  // Na tela os cards por fundo vão até a borda (`.pnl-fund-row`, width 100%); na foto, do tamanho da maior tabela.
  for (const row of clone.querySelectorAll('.pnl-fund-row')) row.style.width = 'fit-content';
  document.body.appendChild(clone);
  return clone;
}

function copySummaryTable(btn) {
  const src = btn.closest('.card')?.querySelector('.section-copy-target') ?? btn.closest('.card');
  const clone = _pnlImageClone(src, false);
  copyElementAsImage(clone, btn).finally(() => document.body.removeChild(clone));
}

/* ── Copiar resumo COM as colunas de preço (Preço Médio + Price Live) ─────── */
function copySummaryTableWithPrices(btn) {
  const src = btn.closest('.card')?.querySelector('.section-copy-target') ?? btn.closest('.card');
  const clone = _pnlImageClone(src, true);
  copyElementAsImage(clone, btn).finally(() => document.body.removeChild(clone));
}

// A imagem do "⎘ Copiar" (sem preços) em data URL — a porta do envio do PnL por WhatsApp
// (conexoes/envios/envio_pnl.py), para a foto sair igual à cópia do botão.
async function pnlImageDataUrl(src, withPrices = false) {
  const clone = _pnlImageClone(src, withPrices);
  try { return await copyImageDataUrl(clone); }
  finally { document.body.removeChild(clone); }
}

/* ── Cor condicional por fonte do price_live ─────────────────────────────── */
function priceLiveStyle(source) {
  switch (source) {
    case 'bbg':       return 'color:var(--green)';
    case 'd1':        return 'color:var(--red)';
    case 'boleta':    return 'color:var(--yellow)';
    case 'jrs':       return 'color:var(--green-dark)';
    case 'manual':    return 'color:var(--accent);font-style:italic';
    case 'marretado': return 'color:var(--accent);font-style:italic';
    default:          return '';
  }
}

function pnlBodyId(group, trader) {
  return `pnl_body_${group}_${trader}`.replace(/[^a-zA-Z0-9]/g, '_');
}

function _pnlTabFilterRows(rows) {
  if (!activePnlTabId) return rows;
  const tab = (typeof TRADER_TABS !== 'undefined') && TRADER_TABS.find(t => t.id === activePnlTabId);
  if (!tab?.filters?.length) return rows;
  /* ⚠️ **Os filtros de TAMANHO ficam de fora daqui** (09/10/2026). Eles escondem linha
     pequena na tabela de Posição; aplicá-los ao PnL APAGA RESULTADO — exposição pequena e
     resultado grande convivem (linha zerada no dia, resíduo de rolagem que girou). Medido na
     aba do PAbinader: o `no_fx_tiny` tirava +30.168 USD do total, com um USD/MXN de +37.457
     entre as linhas descartadas. Os filtros de ESCOPO (`no_hedge_cambial`, `no_cash`)
     continuam valendo: ali a linha não é pequena, é de outra natureza.
     A lista mora no `pos-helpers.js` (`FILTROS_SO_TAMANHO`) para não driftar das outras duas
     seções que fazem a mesma distinção. */
  const soTam = (typeof FILTROS_SO_TAMANHO !== 'undefined') ? FILTROS_SO_TAMANHO : new Set();
  const tabFs = FILTERS.filter(f => tab.filters.includes(f.id) && activeFilters.has(f.id)
                                 && !soTam.has(f.id));
  return rows.filter(r => tabFs.every(f => f.fn(r)));
}

/* ── PnL row helpers ─────────────────────────────────────────────────────── */
// Mesma chave da tabela de posições (positions.js:rowKey) — delega para não driftar.
function pnlRowKey(r) {
  return rowKey(r);
}

/* ══ CÂMBIO PELO SALDO DE CADA MOEDA (21/12/2026) ═══════════════════════════════════════
   O gerencial vê o livro de câmbio por VÉRTICE, na moeda-base do par (USD no USD/COP). Numa
   rolagem as pontas em dólar não fecham e a de COP fecha — e a conta antiga (qtd × Δforward)
   dava PnL de COP ao dólar que sobra. Aqui cada linha é o que ela é: DUAS pernas, uma em cada
   moeda; o livro é em USD; o resultado é a variação de cada moeda NÃO-USD contra o dólar, no
   forward do vértice — crosses inclusive (EUR/MXN = EUR e MXN, cada um contra o dólar).
     U_c = dólares por 1 unidade de c no vencimento  ·  estoque = Σ saldo_abertura × (U1 − U0)
     boleta do dia = pernas dela valendo U1 a partir de zero
   Mesma conta do backend (`positions/fx_saldos.leg_breakdown`, travada em
   tests/test_fx_saldos.py). Aqui ela existe por causa da MARRETA de preço do par, que manda no
   U1 (e a perna do dia sai da própria linha, então a automática só Oracle não precisa do Sophis). */
function _pnlAllRows(data) {
  return data?._fxExtra?.length ? data.rows.concat(data._fxExtra) : (data?.rows || []);
}

function fxSaldosAttach(tabId) {
  const data = posDataByTab[tabId];
  if (!data?.rows) return;
  let blk = (data.fx_saldos && !data.fx_saldos.erro) ? data.fx_saldos : null;   // snapshot/payload
  const c = (typeof fxSaldosByTab !== 'undefined') ? fxSaldosByTab[tabId] : null;
  if (!blk && c && (typeof _fxSaldosValido !== 'function' || _fxSaldosValido(tabId))) blk = c.data;
  data._fxSaldos = blk || null;
  data._fxExtra = [];
  for (const r of data.rows) { delete r._fxs; }
  if (!blk) return;
  const key = (o, pair) => [o.group, o.trader, o.area, o.subarea, o.strategy, pair,
    String(o.maturity || '').slice(0, 10)].map(v => v == null ? '' : String(v)).join('||');
  const byKey = new Map();
  for (const e of blk.entries || []) {
    const k = key(e, e.pair);
    let m = byKey.get(k);
    if (!m) byKey.set(k, m = { lo: [0, 0], byFund: {}, e });
    m.lo[0] += e.base_open; m.lo[1] += e.ctr_open;
    const f = m.byFund[e.fund_label] || (m.byFund[e.fund_label] = [0, 0]);
    f[0] += e.base_open; f[1] += e.ctr_open;
  }
  const used = new Set();
  for (const r of data.rows) {
    if (!r.is_fx) continue;
    const k = key(r, r.instrument_name);
    const m = used.has(k) ? null : byKey.get(k);
    used.add(k);
    // gerencial com abertura e o Sophis sem nada: conta antiga (o quadro conta a linha)
    if (!m && !byKey.has(k) && (r.opening_qty ?? 0) !== 0) continue;
    r._fxs = { lo: m ? m.lo : [0, 0], byFund: m ? m.byFund : {}, rates: blk.rates || {} };
  }
  const navOf = (g, t) => {
    const r = data.rows.find(x => x.group === g && x.trader === t && x.nav);
    if (r) return r.nav;
    if (data.rf_sleeve && g === data.rf_sleeve.group) return data.rf_sleeve.nav;
    return data.traders?.[t] ?? null;
  };
  for (const [k, m] of byKey) {
    if (used.has(k)) continue;
    const e = m.e, mat = String(e.maturity || '').slice(0, 10);
    data._fxExtra.push({
      group: e.group, trader: e.trader, area: e.area, subarea: e.subarea, strategy: e.strategy,
      instrument_name: e.pair, instrument_reference: `${e.pair} ${mat.replace(/-/g, '/')}`,
      maturity: mat, is_fx: true, fx_so_saldo: true, currency: e.ccy_ctr,
      opening_qty: 0, traded_qty: 0, final_qty: 0, buy_qty: 0, sell_qty: 0, price: null,
      nav: navOf(e.group, e.trader),
      _fxs: { lo: m.lo, byFund: m.byFund, rates: blk.rates || {} },
    });
  }
}

// Linhas por fundo das linhas só-de-saldo (o split do PortfolioRF), uma por fundo com perna.
function _fxExtraFundRows(data) {
  const out = [];
  for (const x of data?._fxExtra || []) {
    for (const fl of Object.keys(x._fxs?.byFund || {})) out.push({ ...x, fund_label: fl });
  }
  return out;
}

function fxLegPnl(r, lo) {
  const f = r._fxs;
  if (!f?.rates) return null;
  lo = lo || f.lo || [0, 0];
  const [a, b] = String(r.instrument_name || '').toUpperCase().split('/').map(x => x.trim());
  if (!a || !b || a.length !== 3 || b.length !== 3) return null;
  const m = String(r.maturity || '').slice(0, 10);
  const R = (c, k) => c === 'USD' ? 1 : ((f.rates[`${c}|${m}`] || {})[k] ?? null);
  let u0a = R(a, 'u0'), u0b = R(b, 'u0'), u1a = R(a, 'u1'), u1b = R(b, 'u1');
  const p0 = r.price;
  if (p0) {
    if (a === 'USD') u0b = 1 / p0; else if (b === 'USD') u0a = p0; else if (u0a != null) u0b = u0a / p0;
  }
  const ik = instKey(r);
  if (priceOverrides.has(ik)) {
    const p1 = priceOverrides.get(ik);
    if (p1) { if (a === 'USD') u1b = 1 / p1; else if (b === 'USD') u1a = p1; else if (u1a != null) u1b = u1a / p1; }
  }
  if (u1a == null || u1b == null) return null;
  const [bo, co] = lo;
  if ((bo && u0a == null) || (co && u0b == null)) return null;
  const bq = r.buy_qty ?? 0, sq = r.sell_qty ?? 0, ab = r.avg_buy_price, av = r.avg_sell_price;
  const estA = bo ? bo * (u1a - u0a) : 0, estB = co ? co * (u1b - u0b) : 0;
  const comp = (bq && ab != null) ? bq * u1a - bq * ab * u1b : 0;
  const vend = (sq && av != null) ? -sq * u1a + sq * av * u1b : 0;
  const finA = bo + (bq - sq), finB = co + (sq * (av ?? 0) - bq * (ab ?? 0));
  return {
    estoque: estA + estB, compra: comp, venda: vend, total: estA + estB + comp + vend,
    ccy: { [a]: { saldo: finA, usd: finA * u1a, est: estA }, [b]: { saldo: finB, usd: finB * u1b, est: estB } },
    tradedTo: a === 'USD' ? b : (b === 'USD' ? a : b), cross: a !== 'USD' && b !== 'USD',
    pairLive: a === 'USD' ? 1 / u1b : (b === 'USD' ? u1a : u1a / u1b),
  };
}

// A conta ANTIGA da linha (qtd do gerencial × Δforward) — só para o quadro declarar a diferença.
function _pnlFxGerencial(r) {
  if (r.fx_so_saldo) return 0;
  const cf = r.calc_factor, p1 = effectivePrice(r);
  if (cf == null || p1 == null) return r.fx_pnl_gerencial ?? r.total_usd ?? 0;
  const p0 = r.price, ab = r.avg_buy_price, av = r.avg_sell_price;
  return (p0 != null ? (r.opening_qty ?? 0) * cf * (p1 - p0) : 0)
       + (ab != null ? (r.buy_qty ?? 0) * cf * (p1 - ab) : 0)
       + (av != null ? (r.sell_qty ?? 0) * cf * (av - p1) : 0);
}

/* Quadro "Câmbio por moeda" da seção de PnL: saldo de cada moeda não-USD, o equivalente em
   dólar e o PnL que ela deu — e a diferença contra a conta pelo gerencial por vértice. */
/* Onde o quadro mora: seção própria "Câmbio por moeda" logo depois da do PnL
   (#fxSaldoSection-*, positions.html — pedido da mesa, 21/12/2026), visível só com câmbio na aba.
   Sem a seção (snapshot estático) o quadro volta para baixo do resumo do PnL. */
function _fxSaldoPorVertice() {
  try { return localStorage.getItem('pos.fxSaldoVert.v1') !== 'moeda'; } catch { return true; }
}
function toggleFxSaldoVertice(tabId) {
  try { localStorage.setItem('pos.fxSaldoVert.v1', _fxSaldoPorVertice() ? 'moeda' : 'vertice'); } catch {}
  const pan = document.getElementById(`fxSaldoPanel-${tabId}`);
  if (pan) pan.outerHTML = renderFxSaldoPanel(null, tabId);
}

function _fxSaldoSecao(tabId, mmRows) {
  const c = document.getElementById(`fxSaldoContainer-${tabId}`);
  if (!c) return renderFxSaldoPanel(mmRows, tabId);
  c.innerHTML = mmRows ? renderFxSaldoPanel(null, tabId, true) : '';
  const sec = document.getElementById(`fxSaldoSection-${tabId}`);
  if (sec) sec.style.display = (mmRows && _fxSaldoTodas(tabId).length) ? '' : 'none';
  return '';
}

/* ⭐ ESCOPO do "Saldo por moeda" = TODOS os livros do trader por padrão (MM, MM Prev, RF do sleeve,
   MM Allocation… — pedido da mesa, 21/12/2026), com botão por livro para recortar. A escolha vale
   só enquanto a página está aberta: toda carga volta a "tudo". ⚠️ A seção de PnL acima continua
   SÓ com os grupos de PnL (`_isPnlGroup`); aqui o PnL é o do recorte escolhido. Os filtros de
   escopo da aba (`no_hedge_cambial`…) valem aqui também. */
const _fxSaldoGrupos = {};          // tabId → Set de livros escolhidos (ausente = todos)
const _FX_SALDO_ORDEM = ['MM', 'MM Allocation', 'Todos', 'MM Prev', 'RF Offshore'];
/* Livro = grupo; linha de OUTRO trader (o sleeve PAbinader/LAguiar na aba do PortfolioRF) vira um livro
   POR TRADER, com o nome dele no botão (pedido da mesa, 21/12/2026: ver só o PortfolioRF, só o LAguiar…). */
function _fxSaldoChave(r, tabId) {
  const dono = (typeof TRADER_TABS !== 'undefined') ? TRADER_TABS.find(t => t.id === tabId)?.trader : null;
  return (dono && r.trader && r.trader !== dono) ? `${r.group}|${r.trader}` : r.group;
}
const _fxSaldoRotulo = k => { const [g, t] = String(k).split('|'); return t || ({ 'RF Offshore': 'RF', 'Todos': 'PortfolioRF' }[g] || g); };
const _fxSaldoOrdem = k => { const [g, t] = String(k).split('|'); return ((_FX_SALDO_ORDEM.indexOf(g) + 99) % 99) * 10 + (t ? 1 : 0); };
function _fxSaldoTodas(tabId) {
  const data = posDataByTab[tabId];
  return data?.rows ? _pnlTabFilterRows(_pnlAllRows(data)).filter(r => r.is_fx) : [];
}
function toggleFxSaldoGrupo(tabId, g) {
  const todos = [...new Set(_fxSaldoTodas(tabId).map(r => _fxSaldoChave(r, tabId)))];
  const sel = new Set(_fxSaldoGrupos[tabId] || todos);
  if (sel.has(g)) { if (sel.size > 1) sel.delete(g); } else sel.add(g);
  if (todos.every(x => sel.has(x))) delete _fxSaldoGrupos[tabId]; else _fxSaldoGrupos[tabId] = sel;
  const pan = document.getElementById(`fxSaldoPanel-${tabId}`);
  if (pan) pan.outerHTML = renderFxSaldoPanel(null, tabId);
}

function renderFxSaldoPanel(_rows, tabId, emSecao = !!document.getElementById(`fxSaldoContainer-${tabId}`)) {
  const data = posDataByTab[tabId];
  const todas = _fxSaldoTodas(tabId);
  const grupos = [...new Set(todas.map(r => _fxSaldoChave(r, tabId)))]
    .sort((a, b) => _fxSaldoOrdem(a) - _fxSaldoOrdem(b) || String(a).localeCompare(String(b)));
  const sel = _fxSaldoGrupos[tabId] || null;
  const fxRows = todas.filter(r => !sel || sel.has(_fxSaldoChave(r, tabId)));
  const id = `fxSaldoPanel-${tabId}`;
  if (!fxRows.length) return `<div id="${id}"></div>`;
  const falhou = typeof _fxSaldosFailed !== 'undefined' && _fxSaldosFailed.has(tabId);
  if (!data?._fxSaldos) {
    return `<div id="${id}" class="card" style="font-size:11.5px;color:var(--yellow)">⚠ Câmbio na conta
      antiga (qtd do gerencial × Δforward)${falhou ? ': o saldo por moeda não carregou — ⟳ da seção de PnL tenta de novo' : ''}.</div>`;
  }
  const agg = {};
  let novo = 0, antigo = 0, nAntiga = 0, crossDia = false;
  for (const r of fxRows) {
    const fx = r._fxs?.rates ? fxLegPnl(r) : null;
    if (!fx) { nAntiga++; const g = _pnlFxGerencial(r); novo += g; antigo += g; continue; }
    novo += fx.total; antigo += _pnlFxGerencial(r);
    const mat = String(r.maturity || '').slice(0, 10);
    const cel = c => {
      const A = agg[c] || (agg[c] = { saldo: 0, usd: 0, est: 0, dia: 0, vert: {} });
      return [A, A.vert[mat] || (A.vert[mat] = { saldo: 0, usd: 0, est: 0, dia: 0 })];
    };
    for (const [c, v] of Object.entries(fx.ccy)) {
      if (c === 'USD') continue;
      for (const X of cel(c)) { X.saldo += v.saldo; X.usd += v.usd; X.est += v.est; }
    }
    const dia = fx.compra + fx.venda;
    if (dia && fx.tradedTo !== 'USD') {
      for (const X of cel(fx.tradedTo)) X.dia += dia;
      if (fx.cross) crossDia = true;
    }
  }
  // moeda que zerou e não deu PnL (perna fechada inteira) não ocupa linha
  const vivo = A => Math.abs(A.usd) >= 0.5 || Math.abs(A.est + A.dia) >= 0.5;
  const ccys = Object.keys(agg).filter(c => vivo(agg[c]))
    .sort((x, y) => Math.abs(agg[y].usd) - Math.abs(agg[x].usd));
  const nf = v => (v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 });   // = fmtMoney da tabela
  let tUsd = 0, tEst = 0, tDia = 0;
  // Quebra por VÉRTICE (pedido da mesa, 21/12/2026): a moeda é o subtotal e, abaixo, o saldo dela
  // em cada data. Botão alterna (`localStorage` `pos.fxSaldoVert.v1`, padrão = por vértice).
  const porVert = _fxSaldoPorVertice();
  // Só o PnL total (pedido da mesa, 21/12/2026): a quebra estoque × boletas do dia saiu da tabela;
  // `est`/`dia` seguem somados porque o total é a soma dos dois.
  const celulas = A => `<td class="num">${nf(A.saldo)}</td><td class="num">${fmtUSD(A.usd)}</td>
      <td class="num">${fmtUSD(A.est + A.dia)}</td>`;
  const linhas = ccys.map(c => {
    const A = agg[c]; tUsd += A.usd; tEst += A.est; tDia += A.dia;
    const verts = Object.keys(A.vert).filter(m => vivo(A.vert[m]) || Math.abs(A.vert[m].saldo) >= 0.5).sort();
    const cab = `<tr${porVert ? ' style="font-weight:600;background:var(--border)"' : ''}><td>${c}${porVert ? ` <span style="font-weight:400;color:var(--text-muted);font-size:10px">${verts.length} vért.</span>` : ''}</td>${celulas(A)}</tr>`;
    if (!porVert) return cab;
    return cab + verts.map(m => `<tr><td style="padding-left:18px;color:var(--text-muted)">${m ? m.split('-').reverse().join('/') : '—'}</td>${celulas(A.vert[m])}</tr>`).join('');
  }).join('');
  const blk = data._fxSaldos;
  const fontes = {};
  for (const v of Object.values(blk.rates || {})) if (v.src0) fontes[v.src0] = (fontes[v.src0] || 0) + 1;
  const tip = 'Cada linha de câmbio é um par de pernas, uma em cada moeda; o livro é em USD, então o '
    + 'PnL é a variação de cada moeda NÃO-USD contra o dólar, no forward do vencimento de cada vértice '
    + '(crosses inclusive: EUR/MXN = EUR e MXN, cada um contra o dólar). Saldo de abertura = acúmulo das '
    + 'boletas do Sophis por vencimento em aberto; do dia = boletas do JDS. U agora = curva BBG da moeda '
    + 'contra o dólar (linear entre o spot e os vértices); U de D-1 = marcação do JRS do par contra USD '
    + 'no vértice (' + (fontes.jrs || 0) + '), curva escalada pela marcação mais próxima (' + (fontes.jrs_escalado || 0)
    + ') ou pelo spot de D-1 da BBG quando a moeda não tem marcação no JRS (' + (fontes.spot_d1 || 0) + '). '
    + 'A conta antiga (qtd do gerencial na moeda-base × Δforward) dá PnL de moeda ao resultado das rolagens '
    + 'travado em dólar, e nenhum PnL a vértice que tem saldo de moeda mas dólar zerado.';
  const avisos = [...(blk.avisos || [])];
  if (nAntiga) avisos.push(`${nAntiga} linha(s) na conta antiga (sem saldo no Sophis ou sem curva).`);
  if (crossDia) avisos.push('Boleta do dia em cross: o resultado dela vai para a moeda cotada.');
  const dif = novo - antigo;
  return `<div id="${id}" class="card" style="flex:0 0 auto">
    <div class="section-title" style="padding:4px 0 8px 0;font-size:12px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
      <span>${emSecao ? '' : 'Saldo por moeda '}<span style="font-weight:400;color:var(--text-muted);font-size:11px">${emSecao ? 'Saldo' : '— saldo'} real de cada moeda contra o dólar</span>
        <span title="${tip.replace(/"/g, '&quot;')}" style="cursor:help;color:var(--text-muted)">ⓘ</span></span>
      <span style="font-size:11px;color:var(--text-muted)" title="Mesmas linhas, conta antiga: quantidade do gerencial na moeda-base × Δforward ÷ spot">Conta pelo gerencial por vértice: ${fmtUSD(antigo)} · diferença ${fmtUSD(dif)}</span>
      <button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:2px 10px;font-size:12px" onclick="toggleFxSaldoVertice('${tabId}')">${porVert ? '⊟ Só moeda' : '⊞ Por vértice'}</button>
      ${grupos.length > 1 ? `<span data-html2canvas-ignore="true" style="display:inline-flex;gap:4px;align-items:center;font-size:11px;color:var(--text-muted)" title="Livros do trader somados no saldo e no PnL deste quadro. Padrão: todos (volta a todos a cada carga). O Resultado da seção PnL acima é só do MM.">Livros:
        ${grupos.map(g => { const on = !sel || sel.has(g);
          return `<button class="btn ${on ? '' : 'btn-secondary'}" style="padding:1px 8px;font-size:11px;${on ? 'background:var(--accent);color:#fff' : 'opacity:.6'}" onclick="toggleFxSaldoGrupo('${tabId}','${_escHtml(g)}')">${on ? '✓ ' : ''}${_escHtml(_fxSaldoRotulo(g))}</button>`; }).join('')}</span>` : ''}
      ${sel ? `<span style="font-size:11px;color:var(--yellow)">recorte: ${[...sel].map(_fxSaldoRotulo).join(' + ')}</span>` : ''}
    </div>
    <table class="data-table" style="white-space:nowrap;width:auto">
      <thead><tr><th>${porVert ? 'Moeda / vencimento' : 'Moeda'}</th><th class="num">Saldo (moeda)</th><th class="num">Equiv. USD</th>
        <th class="num">PnL</th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="4" class="no-data">Sem saldo em moeda.</td></tr>'}</tbody>
      ${ccys.length ? `<tfoot><tr><td><b>Total</b></td><td></td><td class="num"><b>${fmtUSD(tUsd)}</b></td>
        <td class="num"><b>${fmtUSD(tEst + tDia)}</b></td></tr></tfoot>` : ''}
    </table>
    ${avisos.length ? `<div style="font-size:11px;color:var(--yellow);margin-top:6px">${avisos.map(a => '⚠ ' + _escHtml(a)).join('<br>')}</div>` : ''}
  </div>`;
}

function buildPnlRowMap(rows) {
  for (const k in pnlRowMap) delete pnlRowMap[k];
  for (const r of rows) pnlRowMap[pnlRowKey(r)] = r;
}

// Quantidades EFETIVAS (DV01) de um SWAP live p/ o PnL: aplica as marretas via swapEffQty
// (o estoque usa `.final`, o remanescente — ver `pnlFor`)
// (abertura/operada/dv01). Fora de swap ou sem o helper → null (usa o backend).
function _swapEff(r) {
  if (r.swap_trade_usd == null || typeof swapEffQty !== 'function') return null;
  return swapEffQty(r);
}

// FUTURO DE DI: AJUSTE DA B3 (PU cheio com o fator do CDI), não DV01 × Δtaxa (07/12/2026).
// Mesma conta do backend (`positions.pricing.pnl.compute_breakdown_di`); `di_ajuste` traz du,
// du_ref, fc e o dólar da conversão. Quantidade na convenção da casa: + = TOMADO (vendido em PU).
// ⭐ Uma função para o consolidado (`pnlFor`) e para o PnL por fundo (`_pnlForFund`): até
// 07/12/2026 a tabela por fundo do PortfolioRF seguia no DV01 × Δtaxa. Sem NAV: bps nulo.
// Devolve null quando a linha não é DI (ou falta insumo) — o chamador segue a conta genérica.
function _pnlDiAjuste(r, nav) {
  const aj = r.di_ajuste;
  if (!aj || !(aj.du > 0) || !aj.brl) return null;
  const t1 = effectivePrice(r);
  if (t1 == null) return null;
  const pu = (t, du) => 100000 / Math.pow(1 + t / 100, du / 252);
  const P1 = pu(t1, aj.du);
  const oq = r.opening_qty ?? 0, bq = r.buy_qty ?? 0, sq = r.sell_qty ?? 0;
  const est  = (r.price != null && aj.du_ref && aj.fc) ? -oq * (P1 - pu(r.price, aj.du_ref) * aj.fc) / aj.brl : 0;
  const comp = r.avg_buy_price  != null ? -bq * (P1 - pu(r.avg_buy_price,  aj.du)) / aj.brl : 0;
  const vend = r.avg_sell_price != null ?  sq * (P1 - pu(r.avg_sell_price, aj.du)) / aj.brl : 0;
  const tot = est + comp + vend;
  return { estoque: est, compra: comp, venda: vend, total: tot, bps: nav ? tot / nav * 10_000 : null };
}

// PnL derivado (PURO — não muta a row) a partir do preço efetivo (marreta → live → boleta → D-1).
// Sem marreta e com preço == price_pnl, reproduz exatamente o breakdown que o backend mandou.
function pnlFor(r) {
  const cf = r.calc_factor, nav = r.nav;
  // SWAP da tela LIVE (consolidado): total = ESTOQUE por TAXA (DV01 REMANESCENTE × Δtaxa) + resultado das
  // BOLETAS (preço médio × marcação, já em USD no backend, campo swap_trade_usd). O estoque
  // escala pela marreta de DV01 (corrige o Oracle); as boletas NÃO escalam. Discrimina pelo
  // swap_trade_usd != null — o swap do SNAPSHOT não seta esse campo e cai no genérico abaixo.
  if (r.swap_trade_usd != null) {
    if (cf == null || nav == null) {   // sem curva (ex. ZAR) → total pronto do backend
      return { estoque: r.estoque_usd, compra: r.compra_usd, venda: r.venda_usd,
               total: r.total_usd, bps: r.result_bps };
    }
    const sp1 = effectivePrice(r);              // taxa live (ou marreta de taxa)
    const sp0 = r.price != null ? r.price : null;   // taxa D-1
    const eff = _swapEff(r);                    // quantidades EFETIVAS (marreta de abertura/operada/dv01)
    // ☠️ DV01 REMANESCENTE (final = abertura + operada), não o de abertura: as boletas já entram
    // medidas contra a marcação de D-1 (`swap_trade_usd`), então marcar a abertura inteira
    // D-1→live contaria o mesmo movimento 2× em todo swap que girou — num swap zerado, o dobro.
    // Ver `swap_pnl._consolidate_swaps`; é também o DV01 que a coluna #PL já imprime.
    const oq = eff ? eff.final : (r.final_qty ?? 0);
    const est = (sp0 != null && sp1 != null) ? oq * cf * (sp1 - sp0) : 0;
    const tot = est + (r.swap_trade_usd || 0);
    return { estoque: est, compra: r.compra_usd, venda: r.venda_usd, total: tot,
             bps: tot / nav * 10_000 };
  }
  if (r.is_fx && r._fxs?.rates) {   // câmbio pelo SALDO de cada moeda (ver `fxLegPnl`)
    const fx = fxLegPnl(r);
    if (fx) return { ...fx, bps: nav ? fx.total / nav * 10_000 : null };
  }
  if (nav != null) {
    const di = _pnlDiAjuste(r, nav);
    if (di) return di;
  }
  const p1 = effectivePrice(r);
  if (cf == null || nav == null || p1 == null) {
    return { estoque: r.estoque_usd, compra: r.compra_usd, venda: r.venda_usd,
             total: r.total_usd, bps: r.result_bps };
  }
  const p0 = r.price != null ? r.price : null;
  const ab = r.avg_buy_price  != null ? r.avg_buy_price  : null;
  const av = r.avg_sell_price != null ? r.avg_sell_price : null;
  const oq = r.opening_qty ?? 0, bq = r.buy_qty ?? 0, sq = r.sell_qty ?? 0;
  const est  = p0 != null ? oq * cf * (p1 - p0) : 0;
  const comp = ab != null ? bq * cf * (p1 - ab) : 0;
  const vend = av != null ? sq * cf * (av - p1) : 0;
  const tot  = est + comp + vend;
  return { estoque: est, compra: comp, venda: vend, total: tot, bps: tot / nav * 10_000 };
}

// Re-render dos valores do PnL (resumo + tbodies já montados) SEM refetch e SEM perder
// estado (colapso do detalhe / linhas ocultas). Usado após uma marreta de preço.
function rerenderPnlValues() {
  if (!pnlData) return;
  rerenderPnlSummary();
  const tabRows = _pnlTabFilterRows(_pnlAllRows(pnlData));
  for (const s of getSections(tabRows)) {
    if (!_isPnlGroup(s.group)) continue;
    const bodyId = pnlBodyId(s.group, s.trader);
    if (!document.getElementById(bodyId)) continue;
    const rows = sortRows(   // tabRows já filtrado por _pnlTabFilterRows (ver renderPnlSections)
      tabRows.filter(r => r.group === s.group && r.trader === s.trader)
    );
    renderPnlTable(rows, bodyId);
  }
}

// Grupos que ganham bloco de PnL. 'MM Allocation' é o grupo próprio do AJakurski
// (funds.TRADER_FUND_GROUPS) — sem ele aqui a aba dele renderizaria PnL vazio.
//
// ⚠️ O sleeve de RF entra SÓ onde há split por fundo — isto é, só na aba do PortfolioRF
// (`pnl_fund_tables` vem nula nas demais). Lá as linhas do sleeve pertencem à tabela
// "Offshore", cujo NAV é o do `JGP RF Ativa Master-A`: é o fundo que detém o veículo, o
// mesmo denominador do #PL delas, e o `includes` daquela tabela já lista o veículo.
// ☠️ Na aba do PRÓPRIO trader do sleeve o PnL é consolidado contra o NAV de MM dele, e ali
// as linhas do RF seriam resultado de OUTRO fundo somado ao dele — pelo mesmo motivo que
// 'MM Prev' nunca entrou nesta lista. O resultado do sleeve se lê na aba do PortfolioRF.
const _isPnlGroup = g => g === 'MM' || g === 'Todos' || g === 'MM Allocation'
  || (!!pnlData?.pnl_fund_tables?.length
      && g === (pnlData?.rf_sleeve?.group ?? 'RF Offshore'));

function rerenderPnlSection(inputEl) {
  const tbodyId = inputEl.closest('tbody').id;
  const tabRows = _pnlTabFilterRows(_pnlAllRows(pnlData));
  for (const s of getSections(tabRows)) {
    if (!_isPnlGroup(s.group)) continue;
    const bodyId = pnlBodyId(s.group, s.trader);
    if (bodyId === tbodyId) {
      // tabRows já vem filtrado por _pnlTabFilterRows (mesmos filtros da tabela de
      // Posição). NÃO reaplicar applyFilters (filtros globais) — isso derrubava Cash
      // do PnL em abas cujo tab.filters não inclui no_cash.
      const rows = sortRows(
        tabRows.filter(r => r.group === s.group && r.trader === s.trader)
      );
      renderPnlTable(rows, tbodyId);
      return;
    }
  }
}

function rerenderPnlSummary() {
  const mmRows    = _pnlTabFilterRows(_pnlAllRows(pnlData)).filter(r => _isPnlGroup(r.group));
  const container = document.getElementById(`pnlContainer-${activePnlTabId}`);
  if (!container) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = renderPnlSummaryBlock(mmRows);
  container.replaceChild(tmp.firstElementChild, container.firstElementChild);
  const pan = document.getElementById(`fxSaldoPanel-${activePnlTabId}`);
  if (pan) pan.outerHTML = renderFxSaldoPanel(mmRows, activePnlTabId);
}

/* ── Edição inline de price_live ─────────────────────────────────────────── */
function pnlStartEdit(cell) {
  if (cell.querySelector('input')) return;  // já em edição
  const key = cell.dataset.key;
  const r   = pnlRowMap[key];
  if (!r) return;
  // FX options: preço guardado como decimal (0.0051); mostra como porcentagem (0.51)
  const isFx    = r.option_subtype === 'fx';
  const ep      = effectivePrice(r);
  const current = ep != null ? (isFx ? ep * 100 : ep) : '';
  cell.innerHTML = `<input type="number" step="any" value="${current}"
    style="width:80px;background:var(--bg);color:var(--text);border:1px solid var(--accent);padding:2px 4px;font-size:inherit;text-align:right">`;
  const input = cell.querySelector('input');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input._cancelled = true; input.blur(); }
  });
  input.addEventListener('blur', () => {
    if (input._cancelled) { rerenderPnlSection(input); return; }
    pnlApplyEdit(input, key);
  });
  input.addEventListener('click', e => e.stopPropagation());
  input.focus();
  input.select();
}

function pnlApplyEdit(input, key) {
  const val = parseFloat(String(input.value).replace(',', '.'));
  if (isNaN(val)) { rerenderPnlSection(input); return; }
  const r = pnlRowMap[key];
  if (!r) return;
  // marreta de preço é GLOBAL por instrumento → grava no priceOverrides e propaga p/ todas as abas
  priceOverrides.set(instKey(r), r.option_subtype === 'fx' ? val / 100 : val);
  if (typeof _markTabsDirtyAndRerender === 'function') _markTabsDirtyAndRerender();
  else { rerenderPnlSection(input); rerenderPnlSummary(); }
}

/* ── Edição inline de price_live no resumo ───────────────────────────────── */
function pnlStartSummaryEdit(cell) {
  if (cell.querySelector('input')) return;
  const rowKeys = JSON.parse(cell.dataset.rowkeys);
  const firstR  = pnlRowMap[rowKeys[0]];
  if (!firstR) return;
  const isFxS   = firstR.option_subtype === 'fx';
  const epS     = effectivePrice(firstR);
  const current = epS != null ? (isFxS ? epS * 100 : epS) : '';
  cell.innerHTML = `<input type="number" step="any" value="${current}"
    style="width:80px;background:var(--bg);color:var(--text);border:1px solid var(--accent);padding:2px 4px;font-size:inherit;text-align:right">`;
  const input = cell.querySelector('input');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input._cancelled = true; input.blur(); }
  });
  input.addEventListener('blur', () => {
    if (input._cancelled) { rerenderPnlSummary(); return; }
    pnlApplySummaryEdit(input, rowKeys);
  });
  input.addEventListener('click', e => e.stopPropagation());
  input.focus();
  input.select();
}

function pnlApplySummaryEdit(input, rowKeys) {
  const val = parseFloat(String(input.value).replace(',', '.'));
  if (isNaN(val)) { rerenderPnlSummary(); return; }
  // marreta GLOBAL por instrumento: aplica a todas as linhas do grupo (todas as maturidades do mesmo par)
  for (const key of rowKeys) {
    const r = pnlRowMap[key];
    if (r) priceOverrides.set(instKey(r), r.option_subtype === 'fx' ? val / 100 : val);
  }
  if (typeof _markTabsDirtyAndRerender === 'function') _markTabsDirtyAndRerender();
  else rerenderPnlValues();
}

/* ── Tabela de resumo (pivot por sub-área + estratégia) ──────────────────── */
// O bloco do resumo quebra por **sub-área + estratégia**, não só sub-área: "Fixed Rates
// Brazil - Directional" e "Fixed Rates Brazil - Inclinação" são livros diferentes e viram
// dois blocos com subtotal próprio. Por isso a estratégia entra TAMBÉM na chave da entry —
// senão o mesmo instrumento em duas estratégias colapsaria numa linha só, presa ao bloco
// da primeira que aparecesse.
// (quando a estratégia repete o nome da sub-área o sufixo é ruído — "Directional -
// Directional" — então some.)
const _pnlGroupLabel = e => (e.subarea ?? '—')
  + (e.strategy && e.strategy !== e.subarea ? ` - ${e.strategy}` : '');

// Agrega as rows por (sub-área, estratégia, instrumento, vencimento). `pnlFn` calcula o PnL
// de cada row: `pnlFor` no consolidado, `_pnlForFund` nas tabelas por fundo do PortfolioRF.
/* ☠️ **`trader` entra na chave — sem ele o PnL por fundo somava DOIS LIVROS numa linha**
   (25/11/2026). Na aba do PortfolioRF o card de cada fundo lista o que está DENTRO daquele
   fundo, e lá convivem o livro do RF e o sleeve do PAbinader/LAguiar (que boletam no mesmo
   veículo). Medido: o `FFF7 Comdty` do `Segregated Portfolio-I` imprimia **23** — 21 do
   PortfolioRF + 2 do PAbinader — numa linha só, sem nada dizer que eram dois donos. As
   linhas sintéticas já chegavam separadas (o `pnlRowKey` tem trader); quem fundia era esta
   agregação de EXIBIÇÃO.
   ⭐ **O total do card NÃO muda** — a soma é a mesma, só passa a ter duas linhas. É isso que
   mantém o card sendo a P&L do FUNDO (que de fato carrega os dois) e ao mesmo tempo
   separado por dono, como a mesa pediu.
   ⚠️ **Fora da aba do PortfolioRF é no-op**: toda outra aba tem um trader só. Mesma razão
   do `trader` no `_NONFX_JOIN_KEYS` do backend e no `fundBreakKey` do break por fundo. */
/* ⭐ Câmbio linear: os VÉRTICES do mesmo par saem numa linha só por padrão (pedido da mesa,
   21/12/2026 — "não precisa de linha para cada vértice"). Botão "Vértices" abre por vértice
   (`localStorage` `pos.pnlVertices.v1`). Só exibição: o PnL de cada vértice é somado, nada muda
   na conta. Linha agregada com mais de um vértice não aceita marreta no resumo (um preço só
   apagaria os pontos de forward) — abrir por vértice ou marretar na tabela de detalhe. */
let _pnlPorVertice = (() => { try { return localStorage.getItem('pos.pnlVertices.v1') === 'por'; } catch { return false; } })();
function togglePnlVertices() {
  _pnlPorVertice = !_pnlPorVertice;
  try { localStorage.setItem('pos.pnlVertices.v1', _pnlPorVertice ? 'por' : 'agregado'); } catch {}
  rerenderPnlSummary();
}

function _pnlAggregate(rows, pnlFn = pnlFor) {
  const map = new Map();
  for (const r of rows) {
    const agrega = r.is_fx && !_pnlPorVertice;
    const mat = agrega ? '*' : (r.maturity ?? '');
    const key = `${r.subarea ?? ''}||${r.strategy ?? ''}||${r.instrument_name ?? ''}||${mat}||${r.trader ?? ''}`;
    if (!map.has(key)) {
      map.set(key, { subarea: r.subarea, strategy: r.strategy, instrument_name: r.instrument_name,
                     trader: r.trader ?? null, is_rf_sleeve: !!r.is_rf_sleeve,
                     opening_qty: 0, buy_qty: 0, sell_qty: 0,
                     buy_price_sum: 0, sell_price_sum: 0,
                     final_qty: 0, total_usd: 0, result_bps: 0,
                     eff_price: effectivePrice(r), price_src: priceSrc(r),
                     price_live_kind: r.price_live_kind ?? null,
                     option_subtype: r.option_subtype ?? null,
                     swap_detail: r.swap_detail ?? null,
                     rowKeys: [], summaryKey: key, vertices: new Map() });
    }
    const e   = map.get(key);
    const pf  = pnlFn(r);
    if (r.is_fx) {
      const m = String(r.maturity ?? '').slice(0, 10);
      if (!e.vertices.has(m)) e.vertices.set(m, pf.pairLive ?? effectivePrice(r));
    }
    const eff = _swapEff(r);   // swap: abertura/final EFETIVAS (marretas); null p/ o resto
    e.opening_qty    += eff ? eff.opening : (r.opening_qty ?? 0);
    e.buy_qty        += r.buy_qty     ?? 0;
    e.sell_qty       += r.sell_qty    ?? 0;
    e.buy_price_sum  += (r.buy_qty  ?? 0) * (r.avg_buy_price  ?? 0);
    e.sell_price_sum += (r.sell_qty ?? 0) * (r.avg_sell_price ?? 0);
    e.final_qty  += eff ? eff.final : (r.final_qty ?? 0);
    e.total_usd  += pf.total ?? 0;
    e.result_bps += pf.bps   ?? 0;
    if (!e.rowKeys.includes(pnlRowKey(r))) e.rowKeys.push(pnlRowKey(r));
  }
  return map;
}

/* Selo do DONO numa linha de sleeve — o par visual da tira azul da tabela de Posição.
   ⚠️ Existe porque a chave de agregação passou a ter `trader`: sem ele, o mesmo instrumento
   pode aparecer DUAS vezes no mesmo bloco do card (uma do RF, uma do sleeve) e as duas
   linhas ficariam idênticas na tela. Silêncio fora do sleeve — nas demais abas nada muda. */
function _pnlDonoBadge(e) {
  if (!e.is_rf_sleeve || !e.trader) return '';
  return ` <span style="font-weight:400;color:var(--text-muted);font-size:10px"` +
         ` title="Linha do sleeve de RF — book de ${_escHtml(e.trader)} dentro do veículo deste` +
         ` fundo. Entra no total do FUNDO (é posição dele), mas não é do livro do PortfolioRF.">` +
         `${_escHtml(e.trader)}</span>`;
}

// Corpo da tabela de resumo a partir das entries agregadas: blocos de sub-área+estratégia
// com subtotal, linhas de instrumento e o Total Geral. Devolve também os totais p/ o header.
function _pnlSummaryBody(map) {
  const groups = new Map();
  for (const e of map.values()) {
    if (_hiddenPnlForTab(activePnlTabId).has(e.summaryKey)) continue;
    const g = _pnlGroupLabel(e);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  }

  let tbody = '';
  let grandUsd = 0, grandBps = 0;

  for (const [g, entries] of groups) {
    let subUsd = 0, subBps = 0;
    for (const e of entries) { subUsd += e.total_usd ?? 0; subBps += e.result_bps ?? 0; }
    grandUsd += subUsd;
    grandBps += subBps;

    // linha do bloco (sub-área + estratégia) já traz o subtotal inline
    tbody += `<tr style="font-weight:600;background:var(--border);border-top:2px solid var(--border)">
      <td style="padding:5px 8px">${g}</td>
      <td></td><td></td>
      <td></td>
      <td class="num">${fmtUSD(subUsd)}</td>
      <td class="num">${fmtBps(subBps)}</td>
      <td></td>
      <td class="col-pnl"></td>
    </tr>`;
    for (const e of entries) {
      const srcLabel   = priceSrcLabel(e.price_src, e.price_live_kind, e.cds);
      const priceColor = priceLiveStyle(e.price_src);
      const rowKeysJson = JSON.stringify(e.rowKeys).replace(/"/g, '&quot;');
      const sk          = e.summaryKey.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const swapAttr    = e.swap_detail
        ? ` data-swaps="${e.swap_detail.map(s => `${s.name}: ${fmtQty(s.qty)}`).join('\n').replace(/"/g, '&quot;')}"`
        : '';
      const tradedQty   = e.buy_qty - e.sell_qty;
      const totalTraded = e.buy_qty + e.sell_qty;
      let avgPriceCell;
      if (totalTraded === 0) {
        avgPriceCell = '<span style="color:var(--text-muted)">—</span>';
      } else if (tradedQty === 0) {
        const abp  = e.buy_qty  > 0 ? e.buy_price_sum  / e.buy_qty  : null;
        const asp  = e.sell_qty > 0 ? e.sell_price_sum / e.sell_qty : null;
        const bStr = abp != null ? (e.option_subtype === 'fx' ? fmtPricePct4(abp) : fmtPrice4(abp)) : '—';
        const sStr = asp != null ? (e.option_subtype === 'fx' ? fmtPricePct4(asp) : fmtPrice4(asp)) : '—';
        avgPriceCell = `${bStr}&nbsp;/&nbsp;${sStr}`;
      } else {
        // posição líquida: custo líquido = (notional compra − notional venda) / qtd líquida
        const avgPrice = (e.buy_price_sum - e.sell_price_sum) / tradedQty;
        avgPriceCell = e.option_subtype === 'fx' ? fmtPricePct4(avgPrice) : fmtPrice4(avgPrice);
      }
      const nVert = e.vertices?.size ?? 0;
      const vertTip = nVert > 1 ? [...e.vertices].sort().map(([m, p]) =>
        `${m ? m.split('-').reverse().join('/') : '—'}: ${p != null ? fmtPrice4(p) : '—'}`).join('&#10;') : '';
      const priceCell = nVert > 1
        ? `<td class="col-pnl num" title="${nVert} vértices agregados — preço de cada um:&#10;${vertTip}&#10;(marreta: abrir por vértice no botão Vértices, ou na tabela de detalhe)" style="color:var(--text-muted);cursor:help">${nVert} vért.</td>`
        : `<td class="col-pnl num" data-rowkeys="${rowKeysJson}"
            title="Fonte: ${srcLabel}"
            onclick="event.stopPropagation();pnlStartSummaryEdit(this)"
            style="cursor:pointer;${priceColor}"
        >${e.option_subtype === 'fx' ? fmtPricePct4(e.eff_price) : fmtPrice4(e.eff_price ?? (nVert === 1 ? [...e.vertices.values()][0] : null))}</td>`;
      tbody += `<tr onclick="hidePnlRow('${sk}')" title="Clique para ocultar" style="cursor:pointer">
        <td style="padding-left:16px"${swapAttr}>${e.instrument_name ?? '—'}${_pnlDonoBadge(e)}</td>
        <td class="num">${fmtQtySummary(e.opening_qty, qtyDec(e))}</td>
        <td class="num">${fmtQtySummary(tradedQty, qtyDec(e))}</td>
        <td class="num">${fmtQtySummary(e.final_qty, qtyDec(e))}</td>
        <td class="num">${fmtUSD(e.total_usd)}</td>
        <td class="num" style="font-weight:600">${fmtBps(e.result_bps)}</td>
        <td class="num">${avgPriceCell}</td>
        ${priceCell}
      </tr>`;
    }
  }

  tbody += `<tr style="font-weight:700;background:var(--border);border-top:2px solid var(--border)">
    <td>Total Geral</td>
    <td></td><td></td>
    <td></td>
    <td class="num">${fmtUSD(grandUsd)}</td>
    <td class="num">${fmtBps(grandBps)}</td>
    <td></td>
    <td class="col-pnl"></td>
  </tr>`;

  return { tbody, grandUsd, grandBps };
}

function _pnlSummaryTableHtml(tbody) {
  return `<table class="data-table pnl-summary-table" style="white-space:nowrap;width:auto">
        <thead><tr>
          <th>Ativo</th>
          <th class="num">Qtd Abertura</th>
          <th class="num">Qtd Operada</th>
          <th class="num">Qtd Final</th>
          <th class="num">Resultado USD</th>
          <th class="num">Result Bps</th>
          <th class="num">Preço Médio</th>
          <th class="col-pnl num">Price Live</th>
        </tr></thead>
        <tbody>${tbody}</tbody>
      </table>`;
}

// Botões que valem p/ a aba inteira (não por tabela) — no split por fundo eles saem
// UMA vez, numa barra acima das duas tabelas.
function _pnlSummaryTools() {
  const _hpCount = _hiddenPnlForTab(activePnlTabId).size;
  const restoreBtn = _hpCount > 0
    ? `<button class="btn" data-html2canvas-ignore="true" style="background:var(--red);color:#fff;padding:2px 10px;font-size:12px" onclick="restorePnlRows()">↩ Restaurar (${_hpCount})</button>`
    : '';
  const settleBtn = `<button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:2px 10px;font-size:12px" title="Busca a marcação de FECHAMENTO de D0 e aplica como preço efetivo: PX_SETTLE dos futuros/opções e, no CÂMBIO, a curva de forward refeita com o BDH daquela data.&#10;O câmbio precisa disso porque o mercado vira o dia às 17h de NY — depois disso o PX_LAST já é preço da sessão seguinte, com spread alargado.&#10;Avisa o que ainda não saiu." onclick="fetchPxSettleD0(this)">⤓ Buscar Settle D0</button>`;
  const temFx = _pnlAllRows(pnlData || {}).some(r => r.is_fx);
  const vertBtn = temFx ? `<button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:2px 10px;font-size:12px" title="Câmbio: vértices do mesmo par ${_pnlPorVertice ? 'abertos (uma linha por vencimento)' : 'agregados numa linha'} — clique para ${_pnlPorVertice ? 'agregar' : 'abrir por vértice'}" onclick="togglePnlVertices()">${_pnlPorVertice ? '⊟ Agregar vértices' : '⊞ Por vértice'}</button>` : '';
  return { restoreBtn, settleBtn: settleBtn + vertBtn };
}

const _pnlCopyBtns = `<button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:2px 10px;font-size:12px;margin-left:auto" onclick="copySummaryTable(this)">⎘ Copiar</button>
        <button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:2px 10px;font-size:12px" onclick="copySummaryTableWithPrices(this)">⎘ Copy w/ Prices</button>`;

function renderPnlSummary(rows) {
  const { tbody, grandUsd, grandBps } = _pnlSummaryBody(_pnlAggregate(rows));
  // Gráfico intradiário ao lado (EMota/ECotrim): o último ponto é este Total Geral. Depois da
  // inserção do HTML (setTimeout) — o gráfico vive num div irmão, fora deste bloco.
  if (typeof PnlIntraday !== 'undefined' && PnlIntraday.TABS[activePnlTabId]) {
    const tab = activePnlTabId;
    setTimeout(() => PnlIntraday.atualizar(tab, grandUsd, grandBps), 0);
  }

  // build header: unique traders with NAV, same style as positions
  const traders     = pnlData?.traders || {};
  const navDate     = pnlData?.nav_date;
  const openingDate = pnlData?.opening_date;
  const uniqueTraders = [...new Set(rows.map(r => r.trader).filter(Boolean))].sort();
  const traderBadges = uniqueTraders.map(t => {
    const nav = traders[t];
    let navStr = '';
    if (nav != null) {
      const base = `NAV: USD ${nav.toLocaleString('en-US', {maximumFractionDigits:0})}`;
      const warn = (navDate && openingDate && navDate !== openingDate)
        ? ` <span style="color:var(--yellow);font-size:11px" title="NAV indisponível para ${openingDate} — usando ${navDate}">⚠ ${navDate}</span>`
        : '';
      navStr = `<span style="font-weight:400;color:var(--text-muted);font-size:12px">${base}${warn}</span>`;
    }
    return `<span style="font-weight:400;color:var(--text-muted);font-size:13px">— ${t}</span> ${navStr}`;
  }).join('<span style="color:var(--border);margin:0 8px">|</span>');

  const { restoreBtn, settleBtn } = _pnlSummaryTools();

  /* ⛔ **O chip "<grupo> fora: <valor>" foi REMOVIDO a pedido da mesa** (15/10/2026).
     O fato que ele dizia continua valendo e importa para quem comparar os dois blocos:
     este bloco é SÓ do grupo MM, enquanto o resultado por moeda da seção "Posição por
     moeda" soma todos os veículos do livro (MM + MM Prev + RF) — medido no PAbinader em
     09/10/2026, FX de MM +214.909 contra +278.608 lá, razão 1,296 (o alvo do Prev).
     Não é erro de conta, é escopo; o NAV do trader cobre só o MM. */

  return `<div class="card">
    <div class="section-copy-target" style="background:var(--bg-card)">
      <div class="section-title" style="padding:8px 0 10px 0;display:flex;align-items:baseline;gap:12px;flex-wrap:wrap">
        <span>MM ${traderBadges}</span>
        ${restoreBtn}
        ${settleBtn}
        ${_pxSettleMsg}
        ${_pnlCopyBtns}
      </div>
      ${_pnlSummaryTableHtml(tbody)}
    </div>
  </div>`;
}

/* ── PnL quebrado por FUNDO (PortfolioRF) ────────────────────────────────── */
// Os dois fundos do PortfolioRF passaram a operar diferente entre si → o consolidado deixou
// de bastar. Cada tabela repete a de resumo, mas com a QUANTIDADE, as BOLETAS e o NAV
// daquele fundo. Preço (live/marreta), preço D-1 e calc_factor são propriedades do
// INSTRUMENTO — vêm da row principal, não do fundo — então marretar preço em qualquer uma
// das tabelas vale para as duas (mesmo `instKey`), como no resto da tela.
// Config (ordem, rótulo, quais fund_labels entram) vem do backend em `pnl_fund_tables`.
function _pnlFundConfig() {
  const cfg = pnlData?.pnl_fund_tables;
  if (!Array.isArray(cfg) || !cfg.length)       return null;
  if (!pnlData?.fund_rows?.length)              return null;
  if (!pnlData?.fund_navs)                      return null;
  return cfg;
}

// Mesma matemática do `pnlFor`, mas tolerante a NAV ausente: o USD sai igual e só os bps
// ficam vazios. (O `pnlFor` cairia no fallback do backend, que é o número CONSOLIDADO —
// errado para um fundo isolado.)
function _pnlForFund(r) {
  const cf = r.calc_factor;
  // SWAP consolidado (mesmo ramo do `pnlFor`): estoque = DV01 do FUNDO × Δtaxa; boletas =
  // a parte já em USD que o backend consolidou POR FUNDO (`swap_trade_usd`, somada em
  // `_pnlSynthFundRows`). A marreta de abertura/DV01 é keyed pelo rowKey — igual nas duas
  // tabelas —, então ela é lida na row PRINCIPAL (`_swapMain`) e aplicada ao fundo na
  // PROPORÇÃO: sem marreta a razão é 1 e o Σ dos fundos bate o consolidado exatamente.
  if (r.swap_trade_usd != null) {
    const bpsOf = tot => (r.nav && tot != null) ? tot / r.nav * 10_000 : null;
    if (cf == null) {   // sem curva (ex. ZAR) → só boletas, total pronto do backend
      return { estoque: r.estoque_usd, compra: r.compra_usd, venda: r.venda_usd,
               total: r.total_usd, bps: bpsOf(r.total_usd) };
    }
    const sp1 = effectivePrice(r);
    const sp0 = r.price != null ? r.price : null;
    let oq = r.final_qty ?? 0;      // DV01 remanescente do fundo — ver o mesmo ponto no `pnlFor`
    const main = r._swapMain, eff = main ? _swapEff(main) : null;
    if (eff && main.final_qty) oq *= eff.final / main.final_qty;
    const est = (sp0 != null && sp1 != null) ? oq * cf * (sp1 - sp0) : 0;
    const tot = est + (r.swap_trade_usd || 0);
    return { estoque: est, compra: r.compra_usd, venda: r.venda_usd, total: tot, bps: bpsOf(tot) };
  }
  if (r.is_fx && r._fxs?.rates) {     // câmbio pelo saldo, com as pernas DO FUNDO (`_fxsLo`)
    const fx = fxLegPnl(r, r._fxsLo || [0, 0]);
    if (fx) return { ...fx, bps: r.nav ? fx.total / r.nav * 10_000 : null };
  }
  const di = _pnlDiAjuste(r, r.nav);   // DI pelo ajuste da B3, como no consolidado
  if (di) return di;
  const p1 = effectivePrice(r);
  if (cf == null || p1 == null) return { estoque: null, compra: null, venda: null, total: null, bps: null };
  const p0 = r.price          != null ? r.price          : null;
  const ab = r.avg_buy_price  != null ? r.avg_buy_price  : null;
  const av = r.avg_sell_price != null ? r.avg_sell_price : null;
  const oq = r.opening_qty ?? 0, bq = r.buy_qty ?? 0, sq = r.sell_qty ?? 0;
  const est  = p0 != null ? oq * cf * (p1 - p0) : 0;
  const comp = ab != null ? bq * cf * (p1 - ab) : 0;
  const vend = av != null ? sq * cf * (av - p1) : 0;
  const tot  = est + comp + vend;
  return { estoque: est, compra: comp, venda: vend, total: tot,
           bps: r.nav ? tot / r.nav * 10_000 : null };
}

// Índice das rows por fundo: rowKey → (fund_label → fund row). Só entram as chaves que
// existem nas rows principais visíveis (mesma filtragem de aba/chips).
function _pnlFundIndex(mainRows) {
  const mainByKey = new Map(mainRows.map(r => [pnlRowKey(r), r]));
  const idx = new Map();
  for (const fr of (pnlData.fund_rows || []).concat(_fxExtraFundRows(pnlData))) {
    const k = pnlRowKey(fr);
    if (!mainByKey.has(k)) continue;
    let m = idx.get(k);
    if (!m) idx.set(k, m = new Map());
    m.set(fr.fund_label, fr);
  }
  return { mainByKey, idx };
}

// Rows sintéticas de um fundo = qtd/boletas somadas dos `includes` + todo o resto (preço,
// calc_factor, classificação) da row principal, com o NAV do fundo.
function _pnlSynthFundRows(mainByKey, idx, includes, nav) {
  const out = [];
  for (const [k, byFund] of idx) {
    let oq = 0, tq = 0, bq = 0, sq = 0, bn = 0, sn = 0, hit = false;
    for (const fl of includes) {
      const fr = byFund.get(fl);
      if (!fr) continue;
      hit = true;
      oq += fr.opening_qty ?? 0;
      tq += fr.traded_qty  ?? 0;
      bq += fr.buy_qty     ?? 0;
      sq += fr.sell_qty    ?? 0;
      bn += (fr.buy_qty  ?? 0) * (fr.avg_buy_price  ?? 0);
      sn += (fr.sell_qty ?? 0) * (fr.avg_sell_price ?? 0);
    }
    if (!hit) continue;
    const main = mainByKey.get(k);
    // câmbio por saldo: as pernas de abertura SÓ dos fundos desta tabela
    const fxLo = main._fxs?.byFund
      ? includes.reduce((a, fl) => { const v = main._fxs.byFund[fl]; return v ? [a[0] + v[0], a[1] + v[1]] : a; }, [0, 0])
      : undefined;
    const row  = { ...main, nav, _fxsLo: fxLo,
                   opening_qty: oq, traded_qty: tq, final_qty: oq + tq,
                   buy_qty: bq, sell_qty: sq,
                   avg_buy_price:  bq ? bn / bq : null,
                   avg_sell_price: sq ? sn / sq : null };
    // SWAP consolidado: o backend consolida o break por fundo com a MESMA rotina das rows
    // principais (router: `_consolidate_swaps` fundo a fundo), então cada fund row já traz
    // os campos de resultado em USD daquele fundo — aqui só se somam os `includes`.
    // `_swapMain` guarda a row principal p/ o `_pnlForFund` ler a marreta de DV01.
    if (main.swap_trade_usd != null) {
      let e = 0, c = 0, v = 0, s = 0, t = 0;
      for (const fl of includes) {
        const fr = byFund.get(fl);
        if (!fr) continue;
        e += fr.estoque_usd    ?? 0;
        c += fr.compra_usd     ?? 0;
        v += fr.venda_usd      ?? 0;
        s += fr.swap_trade_usd ?? 0;
        t += fr.total_usd      ?? 0;
      }
      Object.assign(row, { estoque_usd: e, compra_usd: c, venda_usd: v,
                           swap_trade_usd: s, total_usd: t, _swapMain: main });
    }
    out.push(row);
  }
  return out;
}

// Chip de origem do NAV de UM fundo (PortfolioRF): "JDS c/ mov." com abertura + movimentação
// no tooltip, ou "JRS abertura" em amarelo quando o JDS ainda não gravou o dia.
function _pnlNavSourceChip(fundLabel) {
  const meta = pnlData?.fund_navs_meta;
  const src  = meta?.nav_sources?.[fundLabel];
  if (!src) return '';
  const f = v => v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (src === 'JDS') {
    const fl = meta?.nav_flows?.[fundLabel] || {};
    const tip = `JDS.NAVS: abertura USD ${f(fl.opening_usd)} + movimentações do dia USD ${f(fl.flow_usd)} = USD ${f(fl.nav_usd)}${fl.updated_at ? ` (gravado ${String(fl.updated_at).replace('T', ' ')})` : ''}`;
    return ` <span style="font-size:10px;color:var(--text-muted)" title="${tip}">· JDS c/ mov. do dia</span>`;
  }
  return ` <span style="font-size:10px;color:var(--yellow)" title="JRS: NAV de abertura — o JDS ainda não gravou as movimentações do dia (grava ~16h)">· JRS abertura</span>`;
}

function renderPnlSummaryByFund(mainRows) {
  const cfg   = _pnlFundConfig();
  const navs  = pnlData.fund_navs || {};
  const { mainByKey, idx } = _pnlFundIndex(mainRows);

  // Cobertura: row principal sem NENHUMA linha de fundo não aparece em tabela alguma —
  // avisar em vez de sumir com o resultado. (O SWAP consolidado era o caso recorrente até
  // set/2026: o break trazia a perna crua e a chave não casava. Hoje o backend consolida o
  // break por fundo com a mesma rotina — `_consolidate_swaps` fundo a fundo.)
  // Linha SIMULADA não é órfã: por definição não existe no break por fundo (não veio do
  // Oracle). Fica fora das duas tabelas e é avisada à parte, sem poluir o alerta de cobertura.
  const orphans = mainRows.filter(r => !r.is_simulated && !idx.has(pnlRowKey(r)));
  const orphanUsd = orphans.reduce((s, r) => s + (pnlFor(r).total ?? 0), 0);
  const simCount = mainRows.filter(r => r.is_simulated).length;

  const cards = cfg.map(t => {
    const nav   = navs[t.fund] ?? null;
    const rows  = _pnlSynthFundRows(mainByKey, idx, t.includes, nav);
    /* ⭐ **Fundo CADASTRADO e ainda sem nada** (03/11/2026): card em tom neutro, não o
       "⚠ NAV indisponível" vermelho. O fundo entra no controle antes de nascer — foi pedido
       assim, para estar à vista no dia 1 — e o ⚠ tem de continuar querendo dizer *problema*:
       ele fica para o fundo que OPERA e está sem NAV. ⛔ Esconder o card (como a 1ª versão
       fazia) é pior que as duas coisas: fundo que some não se distingue de fundo que alguém
       esqueceu de cadastrar, e foi exatamente assim que a mesa reparou. */
    if (t.ativo === false && nav == null && !rows.length) {
      /* ⚠️ Sem `max-width` aqui: os cards da seção são todos da largura do maior
         (ver `.pnl-fund-row`), e um teto só neste faria o card neutro — o único que
         aparece quando um fundo ainda não operou — ser o único fora do alinhamento. */
      return `<div class="card" style="flex:0 0 auto">
        <div class="section-title" style="padding:4px 0 8px 0;font-size:12px">
          <span>${t.label}
            <span style="font-weight:400;color:var(--text-muted);font-size:11px">— ${t.fund.replace(/-[A-Z]$/, '')}</span>
          </span>
        </div>
        <div style="font-size:11.5px;color:var(--text-muted);line-height:1.6">
          Cadastrado no controle, <b>ainda sem NAV e sem posição</b> — o fundo não operou
          nesta data. A tabela aparece sozinha quando ele tiver uma das duas.
        </div>
      </div>`;
    }
    const { tbody, grandUsd } = _pnlSummaryBody(_pnlAggregate(rows, _pnlForFund));
    const navStr = nav != null
      ? `NAV: USD ${nav.toLocaleString('en-US', {maximumFractionDigits:0})}${_pnlNavSourceChip(t.fund)}`
      : `<span style="color:var(--red)">⚠ NAV indisponível — bps em branco</span>`;
    const sleeves = t.includes.filter(fl => fl !== t.fund);
    /* ☠️ **A CLASSE do veículo NÃO pode ser apagada** (24/11/2026). O `.replace(/-[A-Z]$/,'')`
       serve ao nome do FUNDO ("JGP RF Ativa Master-A" → "… Master"), onde o `-A` é ruído de
       cadastro — mas num VEÍCULO a classe é a identidade. Com os dois veículos no ar (desde
       04/11/2026) as duas tabelas imprimiam **"+ JGP Offshore Segregated Portfolio"**, a MESMA
       string, e nada na tela dizia qual delas era o `-N` e qual era o `-I`.
       ⚠️ O prefixo "JGP " sai (como em todo rótulo de veículo da tela); a classe fica. */
    const sleeveStr = sleeves.length
      ? ` <span style="font-weight:400;color:var(--text-muted);font-size:10px" title="Veículo sem NAV próprio; suas posições entram nesta tabela">+ ${sleeves.map(s => s.replace(/^JGP /, '')).join(', ')}</span>`
      : '';
    return `<div class="card" style="flex:0 0 auto">
      <div class="section-copy-target" style="background:var(--bg-card)">
        <div class="section-title" style="padding:4px 0 8px 0;font-size:12px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
          <span>${t.label}
            <span style="font-weight:400;color:var(--text-muted);font-size:11px">— ${t.fund.replace(/-[A-Z]$/, '')}</span>${sleeveStr}
            <span style="font-weight:400;color:var(--text-muted);font-size:11px;margin-left:6px">${navStr}</span>
          </span>
          ${_pnlCopyBtns}
        </div>
        ${_pnlSummaryTableHtml(tbody)}
      </div>
    </div>`;
  }).join('');

  const { restoreBtn, settleBtn } = _pnlSummaryTools();
  const navDate = pnlData?.portfoliorf_nav_date;
  const navWarn = (navDate && pnlData?.opening_date && navDate !== pnlData.opening_date)
    ? `<span style="color:var(--yellow);font-size:11px" title="NAV por fundo indisponível para ${pnlData.opening_date}">⚠ NAV de ${navDate}</span>`
    : '';
  // Origem do NAV (out/2026): JDS.NAVS traz o NAV COM as movimentações do dia (aplicações −
  // resgates), gravado ~16h; antes disso o backend cai no JRS (abertura) e diz isso aqui.
  const navSrcLabel = pnlData?.fund_navs_meta?.nav_source_label;
  const navSrc = navSrcLabel
    ? `<span style="color:${/^JDS \(/.test(navSrcLabel) ? 'var(--text-muted)' : 'var(--yellow)'};font-size:11px" title="NAV de cota ${navDate ?? ''}. JDS = NAV oficial + movimentações do dia (o que o sistema de boletas usa p/ alocar); JRS = NAV de abertura, usado enquanto o JDS não gravou o dia (~16h).">NAV: ${navSrcLabel}</span>`
    : '';
  const orphanWarn = orphans.length
    ? `<span style="color:var(--yellow);font-size:11px" title="${[...new Set(orphans.map(r => r.instrument_name))].join(', ')}">⚠ ${orphans.length} posição(ões) sem break por fundo (${fmtUSD(orphanUsd)}) — fora das tabelas por fundo</span>`
    : '';
  const simWarn = simCount
    ? `<span style="color:var(--yellow);font-size:11px" title="Linha hipotética, sem fundo — aparece só no resumo consolidado e na tabela de Posição">⚡ ${simCount} linha(s) simulada(s) fora do split por fundo</span>`
    : '';

  return `<div class="pnl-fund-split">
    <div class="section-title" style="padding:4px 0 8px 0;font-size:12px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
      <span>PnL por fundo <span style="font-weight:400;color:var(--text-muted);font-size:11px">— PortfolioRF</span></span>
      ${navSrc}
      ${navWarn}
      ${orphanWarn}
      ${simWarn}
      ${restoreBtn}
      ${settleBtn}
      ${_pxSettleMsg}
    </div>
    <div class="pnl-fund-row">${cards}</div>
  </div>`;
}

// Bloco de resumo da aba: split por fundo no PortfolioRF, consolidado no resto.
// SEMPRE devolve UM elemento raiz — `rerenderPnlSummary` troca `container.firstElementChild`.
function renderPnlSummaryBlock(rows) {
  return _pnlFundConfig() ? renderPnlSummaryByFund(rows) : renderPnlSummary(rows);
}

/* ── Thead ───────────────────────────────────────────────────────────────── */
function pnlThead() {
  const d = detailVisible ? '' : 'style="display:none"';
  return `<thead><tr>
    <th class="col-detail" ${d}>Área</th>
    <th class="col-detail" ${d}>Sub-área</th>
    <th class="col-detail" ${d}>Estratégia</th>
    <th>Instrumento</th>
    <th>Vencto</th>
    <th class="num">Qtd Abertura</th>
    <th class="num">Preço D-1</th>
    <th class="num">Price Live</th>
    <th class="num">C Qtd</th>
    <th class="num">Preço Médio C</th>
    <th class="num">V Qtd</th>
    <th class="num">Preço Médio V</th>
    <th class="col-pnl num">Estoque USD</th>
    <th class="col-pnl num">Compra USD</th>
    <th class="col-pnl num">Venda USD</th>
    <th class="col-pnl num">Total USD</th>
    <th class="col-pnl num">Result Bps</th>
  </tr></thead>`;
}

/* ── Render sections ─────────────────────────────────────────────────────── */
function renderPnlSections(data, tabId) {
  const tabRows   = _pnlTabFilterRows(_pnlAllRows(data));
  const sections  = getSections(tabRows).filter(s => _isPnlGroup(s.group));
  const traders   = data.traders || {};
  const container = document.getElementById(`pnlContainer-${tabId}`);
  // Container dos cards COLAPSADOS "(detalhe)", que vivem no fim da aba, abaixo do
  // Assistente (ver o comentário de ordem em positions.html). Ausente → os cards saem
  // logo depois do resumo, como antes (é o caso do snapshot estático).
  const detailContainer = document.getElementById(`pnlDetailContainer-${tabId}`);

  const mmRows = tabRows.filter(r => _isPnlGroup(r.group));   // tabRows já filtrado (ver rerenderPnlValues)

  // Card de largura cheia (11/12/2026, ver `renderSectionsForTab` no pos-tabs.js). Nas abas com o
  // gráfico intradiário o container divide a linha com ele (`.pnl-com-intraday`): ali fica do
  // tamanho da tabela e o gráfico pega o resto.
  container.style.display       = 'flex';
  container.style.flexDirection = 'column';
  container.style.flex          = container.parentElement?.classList.contains('pnl-com-intraday') ? '0 0 auto' : '';
  // No split por fundo o bloco pode ficar mais largo que a página: clampar aqui (o
  // containing block é o #pnlSection-*, de largura conhecida) faz o `overflow-x:auto` da
  // `.pnl-fund-row` rolar DENTRO da seção em vez de a página inteira rolar de lado.
  container.style.maxWidth      = _pnlFundConfig() ? '100%' : '';
  // `flex` (block-level) + `align-items:flex-start` — ver a nota no `prevContainer` do
  // pos-tabs.js: dois inline-flex irmãos dividem a mesma linha.
  if (detailContainer) {
    detailContainer.style.display       = 'flex';
    detailContainer.style.flexDirection = 'column';
    detailContainer.style.alignItems    = 'stretch';   // card de largura cheia
  }
  const detailCards = sections.map(s => {
    // Card do sleeve de RF: NAV do fundo que detém o veículo, não o NAV de MM do trader
    // (ver funds.RF_SLEEVE_* e o mesmo tratamento em pos-tabs.renderSectionsForTab).
    const nav    = (pnlData?.rf_sleeve && s.group === pnlData.rf_sleeve.group)
      ? pnlData.rf_sleeve.nav
      : traders[s.trader];
    const navStr = nav
      ? `<span style="font-weight:400;color:var(--text-muted);font-size:12px">NAV: USD ${nav.toLocaleString('en-US', {maximumFractionDigits:0})}</span>`
      : '';
    const bodyId = pnlBodyId(s.group, s.trader);
    const wrapId = `${bodyId}_wrap`;
    return `
    <div class="card">
      <div style="cursor:pointer;user-select:none" onclick="(function(btn,wrap){
        var open=wrap.style.display!=='none';
        wrap.style.display=open?'none':'';
        btn.textContent=open?'▶':'▼';
      })(this.querySelector('.pnlDetailArrow'),document.getElementById('${wrapId}'))">
        <div class="section-title" style="padding:0 0 10px 0;display:flex;align-items:baseline;gap:16px">
          <span>${s.group} <span style="font-weight:400;color:var(--text-muted);font-size:13px">— ${s.trader}</span> <span style="font-weight:400;color:var(--text-muted);font-size:12px">(detalhe)</span></span>
          ${navStr}
          <span class="pnlDetailArrow" style="margin-left:auto;font-size:13px;color:var(--text-muted)">▶</span>
        </div>
      </div>
      <div id="${wrapId}" style="display:none;overflow-x:auto">
        <table class="data-table" style="white-space:nowrap;width:auto">
          ${pnlThead()}
          <tbody id="${bodyId}"></tbody>
        </table>
      </div>
    </div>`;
  }).join('');

  // ⚠️ O resumo tem de ser o `firstElementChild` do #pnlContainer-*: é por ele que o
  // `rerenderPnlSummary` troca o bloco sem remontar a seção inteira.
  container.innerHTML = renderPnlSummaryBlock(mmRows) + _fxSaldoSecao(tabId, mmRows)
    + (detailContainer ? '' : detailCards);
  if (detailContainer) detailContainer.innerHTML = detailCards;

  for (const s of sections) {
    const bodyId = pnlBodyId(s.group, s.trader);
    const rows   = sortRows(
      tabRows.filter(r => r.group === s.group && r.trader === s.trader)
    );
    renderPnlTable(rows, bodyId);
  }
}

/* ── Render tbody ────────────────────────────────────────────────────────── */
function renderPnlTable(rows, tbodyId) {
  const body = document.getElementById(tbodyId);
  if (!body) return;

  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="17" class="no-data">Nenhuma posição encontrada.</td></tr>';
    return;
  }

  const d = detailVisible ? '' : 'style="display:none"';
  let prevArea    = null;
  let prevSubarea = null;
  let subareaIdx  = -1;

  body.innerHTML = rows.map((r, i) => {
    const newArea    = r.area    !== prevArea;
    const newSubarea = r.subarea !== prevSubarea;
    if (newSubarea) subareaIdx++;
    const rowClass  = subareaIdx % 2 === 0 ? 'group-odd' : 'group-even';
    const areaClass = newArea && i > 0 ? 'area-divider' : '';
    prevArea    = r.area;
    prevSubarea = r.subarea;

    const swapAttr = r.swap_detail
      ? ` data-swaps="${r.swap_detail.map(s => `${s.name}: ${fmtQty(s.qty)}`).join('\n').replace(/"/g, '&quot;')}"`
      : '';
    const pf  = pnlFor(r);
    const fxv = (r.is_fx && r._fxs?.rates && !priceOverrides.has(instKey(r))) ? pf.pairLive : null;
    const ep  = fxv ?? effectivePrice(r);
    const src = priceSrc(r);
    const eff = _swapEff(r);                     // swap: abertura EFETIVA (marreta) p/ a qtd
    const oq  = eff ? eff.opening : (r.opening_qty ?? 0);
    const bq  = r.buy_qty  ?? 0;
    const sq  = r.sell_qty ?? 0;
    return `<tr class="${rowClass} ${areaClass}">
      <td class="col-detail" ${d}>${r.area     ?? '—'}</td>
      <td class="col-detail" ${d}>${r.subarea  ?? '—'}</td>
      <td class="col-detail" ${d}>${r.strategy ?? '—'}</td>
      <td${swapAttr}>${r.instrument_name ?? '—'}${r.fx_so_saldo ? ' <span style="font-size:10px;color:var(--text-muted)" title="Vértice que o gerencial não carrega como posição (a perna em dólar zerou), mas com saldo na outra moeda — ex.: a ponta de uma rolagem. Entra no PnL pelo saldo; não aparece na tabela de Posição.">· só saldo</span>' : ''}</td>
      <td>${fmtDate(r.maturity)}</td>
      <td class="num">${fmtQty(oq, qtyDec(r))}</td>
      <td class="num">${r.option_subtype === 'fx' ? fmtPricePct4(r.price) : fmtPrice4(r.price)}</td>
      <td class="num" data-key="${pnlRowKey(r).replace(/"/g, '&quot;')}"
          title="${fxv != null ? 'Câmbio pelo saldo: taxa do par refeita da curva de cada moeda contra o dólar no vencimento (BBG, linear entre o spot e os vértices)' : 'Fonte: ' + priceSrcLabel(src, r.price_live_kind, r.cds)}"
          onclick="pnlStartEdit(this)"
          style="cursor:pointer;${priceLiveStyle(src)}"
      >${r.option_subtype === 'fx' ? fmtPricePct4(ep) : fmtPrice4(ep)}</td>
      <td class="num">${bq ? fmtQty(bq, qtyDec(r))  : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td class="num">${r.avg_buy_price  != null ? (r.option_subtype === 'fx' ? fmtPricePct4(r.avg_buy_price)  : fmtPrice4(r.avg_buy_price))  : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td class="num">${sq ? fmtQty(sq, qtyDec(r)) : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td class="num">${r.avg_sell_price != null ? (r.option_subtype === 'fx' ? fmtPricePct4(r.avg_sell_price) : fmtPrice4(r.avg_sell_price)) : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td class="col-pnl num">${fmtUSD(pf.estoque)}</td>
      <td class="col-pnl num">${fmtUSD(pf.compra)}</td>
      <td class="col-pnl num">${fmtUSD(pf.venda)}</td>
      <td class="col-pnl num">${fmtUSD(pf.total)}</td>
      <td class="col-pnl num">${fmtBps(pf.bps)}</td>
    </tr>`;
  }).join('');
}
