/* ── Casca de abas unificada (padrão Monitor RF) ──────────────────────────────
   Um ÚNICO controlador delegado no #tabbar troca as abas (10 botões / 11 painéis — o
   botão do Hedge Cambial serve duas telas). _showPanel faz a
   parte comum (toggle .on no botão + no painel, via CSS .tab/.tab.on); cada
   show*Tab mantém só o seu despacho (lazy-load / prefetch / dirty-state).
   No snapshot estático (sem #tabbar nem painéis .tab) _showPanel é inócuo. */
function _showPanel(key) {
  document.querySelectorAll('#tabbar .tabbtn').forEach(b =>
    b.classList.toggle('on', b.dataset.tab === key));
  document.querySelectorAll('.tab').forEach(p =>
    p.classList.toggle('on', p.id === 'tab-' + key));
}

// Roteia data-tab → o despacho específico da aba (preserva lazy-load/prefetch/dirty).
function activateTab(key) {
  switch (key) {
    case 'dolarconsol': showDolarConsolTab(); break;
    case 'dolar':       showDolarTab();       break;
    case 'rolagem':     showRolagemTab();     break;
    /* ⚠️ As 3 abaixo vivem em módulos que o SNAPSHOT publicado não carrega (ele leva um
       subconjunto — ver `snapshot/viewer/index.html` e `snapshot/deps_viewer.py`). Sem a
       guarda, clicar num botão que lá não existe daria `ReferenceError`; com ela, o
       despachante simplesmente não conhece aquela aba, que é a verdade. */
    case HEDGE_TAB_ID:
      if (typeof showControleTab === 'function') showControleTab();   // pos-hedge.js
      break;
    case BOLETAS_TAB_ID:
      if (typeof showBoletasTab === 'function') showBoletasTab();     // pos-boletas.js
      break;
    case MARGEM_TAB_ID:
      if (typeof showMargemTab === 'function') showMargemTab();       // IMPAR / VISTA (pos-margem.js)
      break;
    case CALC_TAB_ID:
      if (typeof showCalcTab === 'function') showCalcTab();            // Calculadora PL (pos-calc.js)
      break;
    case CONSOL_TAB_ID:
      if (typeof showConsolTab === 'function') showConsolTab();        // Consolidado (pos-consol.js)
      break;
    default:            showTraderTab(key);   break;   // emota/ecotrim/portfoliorf/other
  }
  // Chip do USD/BRL: só nas abas que saem do /reference (trader + Análise de Opções).
  // Nas demais ele some — o modo não toca os números daquelas telas.
  if (typeof renderUsdbrlChip === 'function') {
    if (TRADER_TABS.some(t => t.id === key))      renderUsdbrlChip(posDataByTab[key]);
    else if (key === 'dolarconsol')               renderUsdbrlChip(dolarConsolData[dolarConsolTrader]);
    else                                          renderUsdbrlChip(null);
  }
  if (typeof simSync === 'function') simSync();   // abas de dólar/rolagem: inativa a simulação
  // ⚠️ A faixa de atalho é POR ABA (`data-scope`): a aba que estava escondida não tinha
  // seção VISÍVEL para o editorial.js varrer (`offsetParent === null`), então a faixa dela
  // nasce vazia e só tem o que listar depois da troca. Sem este refresh o atalho aparece
  // em branco na 1ª vez que se abre a aba — e enche sozinho no primeiro resize, que é o
  // tipo de bug que se lê como "às vezes não aparece".
  if (window.JGPSecNav) window.JGPSecNav.refresh();
  if (typeof renderPrecosSelo === 'function') renderPrecosSelo();   // selo de preços: só nas abas de trader
}

// Listener delegado único. #tabbar existe (scripts no fim do <body>); ausente no snapshot.
(function initTabbar() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  bar.addEventListener('click', e => {
    const btn = e.target.closest('.tabbtn');
    if (btn && bar.contains(btn)) activateTab(btn.dataset.tab);
  });

  /* Publica a altura da tabbar para o atalho de seções se ancorar ABAIXO dela — são três
     barras fixas empilhadas (navbar global → esta → atalho) e o CSS em positions.html soma
     as três. Via ResizeObserver e não só no `load`: em tela estreita a tabbar quebra de
     linha (são 10 abas) e a faixa de seções ficaria POR BAIXO dela — mesmo sintoma que o
     nav.js já trata na navbar global. O `+3` casa o `top: calc(var(--jgp-nav-h) + 3px)`
     da `.tabbar` no CSS. */
  const pubTabbarH = () => {
    document.documentElement.style.setProperty('--jgp-tabbar-h', (bar.offsetHeight + 3) + 'px');
    if (window.JGPSecNav) window.JGPSecNav.refresh();
  };
  pubTabbarH();
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(pubTabbarH)).observe(bar);
  window.addEventListener('resize', pubTabbarH, { passive: true });
})();

function showTraderTab(tabId) {
  activeTraderTab = tabId;
  _showPanel(tabId);
  if (!posDataByTab[tabId]) {
    loadPositionsForTab(tabId);
  } else {
    // aba já carregada — re-alinha e aplica marretas pendentes (dirty) a partir do cache, sem refetch
    requestAnimationFrame(() => _alignAuxTables(tabId));
    const wasDirty = _dirtyTabs.delete(tabId);
    if (wasDirty) { renderSectionsForTab(tabId, posDataByTab[tabId].rows); renderWdoUcToggle(tabId); }
    // Cache do PREFETCH não tem a 2ª onda do PnL (saldo de câmbio por moeda): dispara ANTES do
    // `loadPnlForTab`, que a vê em voo e espera.
    if (!_fxSaldosValido(tabId)) loadFxSaldosForTab(tabId);
    if (typeof loadPnlForTab === 'function') {
      loadPnlForTab(tabId);
      if (wasDirty && typeof rerenderPnlValues === 'function') rerenderPnlValues();
    }
    // Cache que veio do PREFETCH não tem as boletas do Sophis (a 2ª onda só roda na aba
    // ativa). Abrir a aba é o gatilho que faltava — sem isto as duas seções de câmbio
    // ficariam vazias até um ⟳ ou um "Atualizar tudo".
    const cfg = TRADER_TABS.find(t => t.id === tabId);
    if (cfg?.fxFromDeals && !fxDealsByTab[tabId]) loadFxDealsForTab(tabId);
  }
  /* ⭐ Mesmo gatilho do `fxFromDeals` acima, pelo mesmo motivo: o "% boletado" do painel de
     REGRAS sai do `/enquadramento-rf`, que é caro (BBG + Oracle) e por isso NÃO roda no
     prefetch — abrir a aba é o gatilho. Inerte fora da aba do PortfolioRF (o painel só existe
     lá) e quando o dado já está em cache. Ver `_rfPreencheLimites` (pos-fundtables.js). */
  if (typeof _rfPreencheLimites === 'function') _rfPreencheLimites();
  renderRestoreBtn();
  if (typeof _syncPnlRestoreBtn === 'function') _syncPnlRestoreBtn();
  if (typeof simSync === 'function') simSync();   // grupos/contador da ferramenta de simulação
  updateBbgBanner();
  if (typeof renderPrecosSelo === 'function') renderPrecosSelo();
}

/* Invalida o cache de TODAS as abas — SEM disparar request nenhum. Cada aba busca de novo
   quando for aberta. Existe porque a "Data ref"/"Forçar D-1" pode ter mudado no meio: servir
   uma aba com dado de outra data em silêncio é pior que refazer o fetch.
   ⚠️ Antes isto só rodava no ramo das abas de trader — os ramos de dólar/rolagem faziam
   `return` cedo e deixavam as demais abas cacheadas na data ANTIGA. */
function _invalidateAllTabs() {
  for (const tab of TRADER_TABS) _dropTabCache(tab.id);
  for (const t of Object.keys(dolarConsolData)) _dropTabCache(DOLAR_CONSOL_TAB_ID, t);
  _dropTabCache(DOLAR_TAB_ID);
  _dropTabCache(ROLAGEM_TAB_ID);
  _dropTabCache(HEDGE_TAB_ID);
  _dropTabCache(BOLETAS_TAB_ID);
}

/* Apaga o cache de UMA aba (e o estado de UI derivado dele). `trader` só vale p/ a aba de
   Análise de Opções, cujo cache é por trader (`dolarConsolData`), não por aba. */
function _dropTabCache(key, trader) {
  if (key === HEDGE_TAB_ID) {   // Controle: o estado são 3 objetos de módulo, não posDataByTab
    hedgeContexto = null;
    hedgePlano = null;
    delete _tabFetchSig[HEDGE_TAB_ID];
    delete _tabFetchedAt[HEDGE_TAB_ID];
    return;                     // hedgeRelatorio NÃO cai: o PDF lido é do usuário, não do servidor
  }
  if (key === DOLAR_CONSOL_TAB_ID) {
    const t = trader ?? dolarConsolTrader;
    delete dolarConsolData[t];
    delete _tabFetchSig[`dc:${t}`];
    delete _tabFetchedAt[`dc:${t}`];
    _dirtyTabs.delete(DOLAR_CONSOL_TAB_ID);
    return;
  }
  if (key === DOLAR_TAB_ID) {   // as três seções da aba são carregadas juntas
    for (const k of [ENQ_RF_TAB_KEY, DOLAR_DIR_KEY]) {
      delete posDataByTab[k];
      delete _tabFetchSig[k];
      delete _tabFetchedAt[k];
    }
  }
  delete posDataByTab[key];
  delete fxDealsByTab[key];   // a 2ª onda (câmbio) é da MESMA data — cai junto
  delete hiddenRows[key];
  delete _tabFetchSig[key];
  delete _tabFetchedAt[key];   // cache apagado não pode deixar carimbo de idade para trás
  _dirtyTabs.delete(key);
  if (typeof resetPnlForTab === 'function') resetPnlForTab(key);
}

/* Descarta SÓ os caches buscados com OUTRA data — preserva os que continuam válidos.
   É o que permite a um ⟳ de seção (PosBusy.refresh, pos-busy.js) não fazer as abas já
   carregadas voltarem a "Carregando…", sem abrir mão da garantia de nunca servir o dia
   errado em silêncio. Nasceu para o antigo "⚡ Só esta aba", que o ⟳ substituiu. */
function _invalidateStaleTabs() {
  const sig = _currentDateSig();
  for (const tab of TRADER_TABS) {
    if (posDataByTab[tab.id] && _tabFetchSig[tab.id] !== sig) _dropTabCache(tab.id);
  }
  for (const t of Object.keys(dolarConsolData)) {
    if (_tabFetchSig[`dc:${t}`] !== sig) _dropTabCache(DOLAR_CONSOL_TAB_ID, t);
  }
  if (posDataByTab[DOLAR_TAB_ID]   && _tabFetchSig[DOLAR_TAB_ID]   !== sig) _dropTabCache(DOLAR_TAB_ID);
  if (posDataByTab[ROLAGEM_TAB_ID] && _tabFetchSig[ROLAGEM_TAB_ID] !== sig) _dropTabCache(ROLAGEM_TAB_ID);
  // ⚠️ `typeof` e não `hedgeContexto &&`: LER um nome não declarado estoura (ao contrário
  //    de atribuir), e o pos-hedge.js não vai no snapshot.
  if (typeof hedgeContexto !== 'undefined' && hedgeContexto
      && _tabFetchSig[HEDGE_TAB_ID] !== sig) _dropTabCache(HEDGE_TAB_ID);
  if (posDataByTab[BOLETAS_TAB_ID] && _tabFetchSig[BOLETAS_TAB_ID] !== sig) _dropTabCache(BOLETAS_TAB_ID);
}

/* ── USD/BRL da conversão das exposições: chip da toolbar ──────────────────────────
   Mostra qual dólar está convertendo as exposições da aba de trader e deixa trocar.
   Default TRAVADO no dólar interno do JRS de D-1 (ver `usdbrlLive` em pos-state.js).
   ⚠️ O chip só aparece nas abas de TRADER: as abas de dólar/enquadramento/rolagem não
   passam pelo /reference e seguem com a régua própria delas — anunciar o modo ali diria
   que ele vale para números que ele não toca. */
function renderUsdbrlChip(data) {
  const el = document.getElementById('usdbrlChip');
  if (!el) return;
  if (!data) { el.style.display = 'none'; return; }
  const n = v => (v == null ? '—'
    : v.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }));
  const locked = data.usdbrl_mode === 'locked';
  el.style.display = '';
  el.className = 'filter-chip ' + (locked ? 'on' : 'off');
  // Data SEM o ano no chip (04/12/2026): ele mora na linha dos botões e, com o ano, quebrava
  // a linha em ~1500px. A data completa vai no hover (1ª linha do title).
  const _dCurta = String(fmtDate(data.usdbrl_jrs_date) || '').replace(/\/\d{4}$/, '');
  el.textContent = locked
    ? `🔒 USD/BRL ${n(data.usdbrl_used)} (JRS ${_dCurta})`
    : `⚡ USD/BRL ${n(data.usdbrl_used)} (live)`;
  el.title = (locked ? `Dólar do JRS de ${fmtDate(data.usdbrl_jrs_date)}.\n` : '') + (locked
    ? 'A CONVERSÃO das exposições está travada no dólar interno do JRS de D-1'
      + (data.usdbrl_bbg != null ? ` (spot da BBG agora: ${n(data.usdbrl_bbg)}).` : '.')
      + '\nClique para converter pelo USDBRL ao vivo.'
    : 'A CONVERSÃO das exposições está usando o USDBRL ao vivo da BBG'
      + (data.usdbrl_jrs != null ? ` (dólar do JRS em D-1: ${n(data.usdbrl_jrs)}).` : '.')
      + '\nClique para travar no dólar de D-1.')
    + '\n\nVale só para a CONVERSÃO (nocional em USD, #PL, DV01). Os PREÇOS — PX_MID/PX_LAST,'
    + '\nprêmio de opção e a curva de forward de câmbio — são sempre ao vivo nos dois modos.';
}

/* Alterna travado ↔ live e recarrega. Não é "Atualizar tudo": as MARRETAS de preço/delta
   são preservadas de propósito — mudou a régua de conversão, não o preço digitado. */
function toggleUsdbrlMode() {
  usdbrlLive = !usdbrlLive;
  // Todo cache de aba foi convertido pelo OUTRO dólar → nenhum serve (a assinatura de
  // `_currentDateSig` já os marcaria como velhos; aqui apagamos para não renderizar o antigo).
  _invalidateAllTabs();
  const el = document.getElementById('usdbrlChip');
  if (el) el.textContent = usdbrlLive ? '⚡ USD/BRL …' : '🔒 USD/BRL …';
  if (TRADER_TABS.some(t => t.id === activeTraderTab)) {
    loadPositionsForTab(activeTraderTab, { prefetch: true });
  } else if (activeTraderTab === DOLAR_CONSOL_TAB_ID) {
    loadDolarConsol(dolarConsolTrader);
  }
}

/* "Atualizar tudo" — a ação GLOBAL da toolbar, e a única que limpa as marretas.
   Refaz ao vivo a aba ativa, apaga o cache de TODAS as abas e faz prefetch das de trader
   (4 requests) para a troca de aba seguir instantânea.

   ⚠️ Não confundir com o ⟳ do título de cada seção (`PosBusy.refresh`, pos-busy.js):
   aquele é a ação ESTREITA — 1 request, e PRESERVA as marretas de preço/delta. A diferença
   de semântica é intencional: "Atualizar tudo" é "quero a foto do mercado agora, esqueça o
   que eu digitei"; o ⟳ é "refaz este dado, mantendo meus ajustes".
   O antigo botão "⚡ Só esta aba" (`{prefetch:false}`) saiu da toolbar — o ⟳ de seção faz o
   mesmo 1 request com granularidade maior. `opts.prefetch:false` continua aceito para quem
   chame daqui/console, mantendo o comportamento de então: preserva as abas já carregadas e
   as marca `_dirtyTabs`, porque as marretas acabaram de ser limpas e elas precisam
   RE-RENDERIZAR do cache (sem request) ao serem abertas — senão mostrariam o DOM antigo,
   com valores marretados que já não existem. */
function reloadActiveTab(opts = {}) {
  const { prefetch = true } = opts;
  // "Atualizar tudo" sempre busca preços/deltas ao vivo → limpa as marretas (fonte única, global).
  priceOverrides.clear();
  deltaOverrides.clear();
  swapOpeningOverrides.clear();
  swapTradedOverrides.clear();
  swapDv01Overrides.clear();
  plOverrides.clear();
  if (prefetch) {
    _invalidateAllTabs();
  } else {
    _invalidateStaleTabs();
    _dropTabCache(activeTraderTab);          // a ativa é a única que refazemos ao vivo agora
    for (const tab of TRADER_TABS) if (posDataByTab[tab.id]) _dirtyTabs.add(tab.id);
    if (Object.keys(dolarConsolData).length) _dirtyTabs.add(DOLAR_CONSOL_TAB_ID);
  }
  if (activeTraderTab === DOLAR_TAB_ID) {
    // "Atualizar tudo" = foto do mercado AGORA → fresh, como o loadDolarConsol abaixo.
    // (A carga preguiçosa ao abrir a aba, em showDolarTab, segue usando o cache.)
    loadDolarExposure({ fresh: true });
    if (typeof loadDolarDirecional === 'function') loadDolarDirecional({ fresh: true });
    loadEnquadramentoRF({ fresh: true });
    return;
  }
  if (activeTraderTab === DOLAR_CONSOL_TAB_ID) {
    loadDolarConsol(dolarConsolTrader, { fresh: true });
    return;
  }
  if (activeTraderTab === ROLAGEM_TAB_ID) {
    loadRolagem();
    return;
  }
  if (activeTraderTab === BOLETAS_TAB_ID) {
    if (typeof loadBoletas === 'function') loadBoletas();
    return;
  }
  if (activeTraderTab === CONSOL_TAB_ID) {
    // Consolidado: só Oracle (quantidades), refaz o grupo escolhido. Ver pos-consol.js.
    if (typeof reloadConsolTab === 'function') reloadConsolTab();
    const _st = document.getElementById('refStatus');
    if (_st) _st.textContent = '';
    return;
  }
  if (activeTraderTab === CALC_TAB_ID) {
    // A Calculadora PL não tem posição: o que ela refaz é o NAV (o denominador de todo PL)
    // e o DV01 por contrato dos ativos. Ver pos-calc.js.
    if (typeof calcEnsureNavs    === 'function') calcEnsureNavs({ force: true });
    if (typeof calcCarregarAtivos === 'function') calcCarregarAtivos(true);
    const _st = document.getElementById('refStatus');
    if (_st) _st.textContent = '';
    return;
  }
  /* ☠️ **Aba que não é de trader não tem `tab.trader`** — e o `loadPositionsForTab` lê esse
     campo de um `TRADER_TABS.find()` que devolve `undefined`. Medido em 30/11/2026 com a
     Calculadora PL aberta: o "Atualizar tudo" imprimia *"Erro ao conectar: Cannot read
     properties of undefined (reading 'trader')"* na barra de status, o que se lê como o
     SERVIDOR fora — e a reação natural de quem viu um número faltando é justamente apertar
     Atualizar. Cada aba sem posição trata o seu refresh acima; o que sobra não tem o que
     refazer, e o certo é não fingir que tentou. (Vale hoje para a aba IMPAR / VISTA, que
     carrega do e-mail e tem o ⟳ próprio dela.) */
  if (!TRADER_TABS.some(t => t.id === activeTraderTab)) {
    const _st = document.getElementById('refStatus');
    if (_st) _st.textContent = '';
    return;
  }
  loadPositionsForTab(activeTraderTab, { fresh: true, prefetch });   // "Atualizar tudo" → preços ao vivo
}

/* Troca o TRADER de uma aba-dropdown (`other` = PAlves/AJakurski/…; `pabinader` =
   PAbinader/LAguiar desde out/2026). Uma função para as duas: o que muda é o id da aba.
   Busca por ID, não por índice: `TRADER_TABS[3]` amarrava isto à POSIÇÃO da aba no array, e
   acrescentar uma aba de trader (o PAbinader ganhou a sua em set/2026) passava a trocar o
   trader da aba ERRADA, sem erro nenhum.
   ⚠️ Limpa TODO o estado por aba que é do trader, não só o `posDataByTab`: a 2ª onda de câmbio
   (`fxDealsByTab`) e as linhas ocultas (`hiddenRows`) são do trader anterior, e o
   `renderFxSectionsForTab` NÃO apaga os containers quando a 2ª onda ainda não chegou (de
   propósito — ver o comentário lá), então a tabela de moedas do PAbinader ficaria na tela sob
   o véu de "Atualizando…" até o câmbio do LAguiar chegar. Por isso os três containers de
   câmbio são esvaziados aqui. */
function changeTabTrader(tabId, trader) {
  const cfg = TRADER_TABS.find(t => t.id === tabId);
  if (!cfg || cfg.trader === trader) return;
  cfg.trader = trader;
  if (typeof salvarTraderDaAba === 'function') salvarTraderDaAba(tabId, trader);   // pos-state.js
  const label = document.getElementById(`${tabId}TraderLabel`);
  if (label) label.textContent = trader;
  delete posDataByTab[tabId];
  delete fxDealsByTab[tabId];
  delete fxSaldosByTab[tabId];
  _fxSaldosFailed.delete(tabId);
  delete hiddenRows[tabId];
  for (const id of [`fxCcyContainer-${tabId}`, `fxFutContainer-${tabId}`, `fxTieout-${tabId}`]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  if (activeTraderTab === tabId) loadPositionsForTab(tabId);
}
// Nome antigo (o `onchange` do HTML já chama `changeTabTrader`; fica p/ quem chamar de fora).

/* ── Load positions for a tab ────────────────────────────────────────────── */
// opts.background: carga silenciosa (prefetch) — não mexe na UI global (status/botão).
// opts.fresh: ignora o cache de preços Bloomberg no backend ("Atualizar tudo" e o ⟳ de seção).
// opts.prefetch: puxar as OUTRAS abas de trader em background depois desta (padrão true).
//   false = 1 request em vez de 4 — é o que o ⟳ de seção usa (PosBusy.refresh).
// opts.soOracle: atualização AUTOMÁTICA (pos-auto.js) — refaz só o Oracle, o backend serve o
//   mercado do último bom (`so_oracle=true`, nenhuma chamada à BBG). Silenciosa: sem véu, sem
//   status, e PRESERVA o estado da tela (linhas ocultas da posição e do PnL, settle buscado).
async function loadPositionsForTab(tabId, opts = {}) {
  const { background = false, fresh = false, prefetch = true, soOracle = false } = opts;
  // Prefetch não duplica carga já em voo: o boot dispara EMota e ECotrim em paralelo
  // (prefetchPriorityTabs) e o prefetchOtherTabs vem logo atrás — sem isto a ECotrim
  // seria pedida duas vezes. A carga de PRIMEIRO PLANO nunca é barrada: ela é ação do
  // usuário ("Atualizar", ⟳, trocar de trader) e tem de ir ao vivo.
  if (background && _posInFlight.has(tabId)) return;
  // Nº deste disparo. Só o ÚLTIMO escreve no cache (ver `_posLoadSeq`, pos-state.js).
  const seq = _posLoadSeq[tabId] = (_posLoadSeq[tabId] || 0) + 1;
  const tab      = TRADER_TABS.find(t => t.id === tabId);
  const refDate  = document.getElementById('refDate').value;
  const status   = document.getElementById('refStatus');
  const srcLabel = document.getElementById('srcLabel');
  const btn      = document.getElementById('btnLoad');
  const container = document.getElementById(`posContainer-${tabId}`);

  // Aviso de "atualizando" nas DUAS seções da aba (Posição e PnL saem deste mesmo
  // request). Vale também no prefetch (`background`): trocar para uma aba que está
  // sendo puxada mostrava painel vazio, sem explicação. Ver pos-busy.js.
  if (!soOracle) PosBusy.on(`ref:${tabId}`);
  if (!background) {
    status.textContent = 'Buscando dados...';
    status.style.color = 'var(--text-muted)';
    btn.disabled = true;
  }

  try {
    // ⚠️ DENTRO do try, para o `finally` sempre desmarcar: acima desta linha há código que
    // pode estourar fora de qualquer catch (no snapshot estático o `PosBusy` nem existe) —
    // e uma aba marcada "em voo" para sempre nunca mais seria buscada pelo prefetch.
    _posInFlight.add(tabId);
    const params = new URLSearchParams({ trader: tab.trader });
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (!tab.useGroups) params.set('use_groups', 'false');
    if (fresh) params.set('fresh', 'true');
    if (soOracle) params.set('so_oracle', 'true');
    applyUsdbrlParam(params);   // USD/BRL da conversão: travado em D-1 (default) × live
    // ⚠️ `fx_from_deals` NÃO entra aqui de propósito — vai na 2ª onda (loadFxDealsForTab).
    // A query de boletas do Sophis custa ~1,5s contra 0,04s das duas do JRS/JDS juntas, e a
    // mesa pediu Posição e PnL na tela antes do câmbio.
    const data = await (await fetch(`${API_BASE}/api/positions/reference?${params}`)).json();

    if (data.error) {
      if (!background) {
        status.textContent = 'Erro: ' + data.error;
        status.style.color = 'var(--red)';
        container.innerHTML = `<div class="card no-data">${data.error}</div>`;
      }
      return;
    }

    // Resposta de uma carga que já foi superada por outra desta MESMA aba → descartada.
    // Chegar por último não a torna a mais nova: escrever aqui deixaria a tela com o dado
    // mais VELHO dos dois, sem erro nenhum.
    if (_posLoadSeq[tabId] !== seq) return;

    posDataByTab[tabId] = data;
    if (soOracle) {
      // ⚠️ Só a assinatura de data: o carimbo de IDADE (`_tabFetchedAt`) é dos PREÇOS — a Análise
      // de Opções reusa o payload com < 10 s achando que o preço é dessa hora (pos-state.js).
      _tabFetchSig[tabId] = _currentDateSig();
      if (typeof _autoNotaOracle === 'function') _autoNotaOracle(tabId);
    } else {
      _noteFetchSig(tabId);
      if (typeof _autoNotaPrecos === 'function') _autoNotaPrecos(tabId, data);
    }
    // Linhas simuladas da aba: repreça e reinjeta ANTES do render (ver pos-simular.js).
    if (typeof simAfterLoad === 'function') await simAfterLoad(tabId);
    noteBbgSource(data);   // estado global (BBG viva/cache) — vale p/ toda a página
    // Apelido da mesa por fundo — global como o acima, e pelo mesmo motivo: o Check
    // Enquadramento é outra aba e pode carregar antes do PortfolioRF. Ver pos-format.js.
    if (typeof rememberFundLabels === 'function') rememberFundLabels(data);
    // NAV por trader + USD/BRL + tickers com DV01 para a Calculadora PL, que não carrega
    // nada por conta própria (pos-calc.js). Mesma porta e mesmo motivo do `rememberFundLabels`.
    if (typeof calcNoteNavs === 'function') calcNoteNavs(data);
    if (tabId === activeTraderTab) {
      positionsData = data;
      status.textContent = '';
      srcLabel.textContent =
        `Abertura: ${fmtDate(data.opening_date)}  |  Boletas: ${fmtDate(data.ref_date)}`;
      renderUsdbrlChip(data);
    }

    if (!soOracle) delete hiddenRows[tabId];   // a automática mantém as linhas ocultas
    if (tabId === activeTraderTab) renderRestoreBtn();
    renderBlacklist(data.blacklist);
    renderExcludedAreas(tabId, data.excluded_rules, data.excluded_count);
    renderSectionsForTab(tabId, data.rows);
    renderWdoUcToggle(tabId);
    if (typeof simSync === 'function') simSync();

    if (soOracle) { if (typeof _pnlRendered !== 'undefined') _pnlRendered.delete(tabId); }   // re-render, mantendo ocultas/settle
    else if (typeof resetPnlForTab === 'function') resetPnlForTab(tabId);  // dados novos → re-render do PnL
    // ⭐ PnL de câmbio pelo SALDO de cada moeda: 2ª onda, disparada ANTES do `loadPnlForTab`
    // para ele já a ver "em voo" e esperar (a Posição acima já está desenhada). A automática só
    // Oracle não a refaz — reaproveita o bloco do dia (`fxSaldosAttach`, pnl.js).
    // Só na aba ATIVA (como a de câmbio abaixo): o prefetch não paga o Sophis — abrir a aba
    // é o gatilho (`showTraderTab`).
    if (!soOracle && tabId === activeTraderTab) loadFxSaldosForTab(tabId);
    if (typeof loadPnlForTab === 'function') loadPnlForTab(tabId);

    // 2ª onda: as seções de câmbio (aba do PAbinader). Sem `await` — Posição e PnL já
    // estão na tela e o câmbio se pinta quando chegar. Só na aba ATIVA: pagar 1,5s de
    // Oracle no prefetch de uma aba que ninguém abriu não se justifica (quem abre depois
    // dispara pelo `showTraderTab`).
    if (tab.fxFromDeals && tabId === activeTraderTab && !soOracle) loadFxDealsForTab(tabId);

    // após a aba ativa carregar, prefetch silencioso das demais (troca de aba instantânea).
    // O "⚡ Só esta aba" passa prefetch:false — as outras carregam ao serem abertas.
    if (!background && prefetch && tabId === activeTraderTab) setTimeout(prefetchOtherTabs, 300);
    if (tabId === activeTraderTab && typeof renderPrecosSelo === 'function') renderPrecosSelo();

  } catch (e) {
    if (!background) {
      status.textContent = 'Erro ao conectar: ' + e.message;
      status.style.color = 'var(--red)';
    }
  } finally {
    if (_posLoadSeq[tabId] === seq) _posInFlight.delete(tabId);
    if (!soOracle) PosBusy.off(`ref:${tabId}`);
    if (!background) btn.disabled = false;
  }
}

/* ── Boot: as DUAS abas prioritárias em PARALELO ──────────────────────────────────────
   EMota é a aba ativa e ECotrim sai junto, sem esperar por ela. Antes a ECotrim entrava na
   fila SEQUENCIAL do `prefetchOtherTabs`, que só começa 300ms DEPOIS da ativa terminar:
   medido, ela ficava pronta em ~9,3s para uma carga que custa 1,5s sozinha.
   As outras três seguem em série no `prefetchOtherTabs` (e pulam o que já está em voo).
   ⚠️ Nada aqui é cache: as duas são buscadas AO VIVO a cada abertura/F5 da página. */
const PRIORITY_PREFETCH_TABS = ['emota', 'ecotrim'];
function prefetchPriorityTabs() {
  for (const id of PRIORITY_PREFETCH_TABS) {
    if (id === activeTraderTab || posDataByTab[id]) continue;
    loadPositionsForTab(id, { background: true });   // sem await → em paralelo com a ativa
  }
  /* ⭐ **BOLETAS DO DIA entra no boot** (16/11/2026, pedido da mesa: *"junto às abas que
     carregam automaticamente no F5, sem precisar entrar, se junte a Boletas do Dia — pode ser
     carregada logo de cara junto com as principais"*). Sem `await`, como as duas acima: ela
     não pode entrar na frente da aba que a mesa está lendo.
     ⚠️ **Não dá para pôr o id em `PRIORITY_PREFETCH_TABS`** — aquele laço chama
     `loadPositionsForTab`, que é das abas de TRADER (monta `?trader=` do `TRADER_TABS`, onde a
     Boletas não está, porque ela não é posição: é o que foi boletado no dia).
     ⚠️ `typeof` porque o SNAPSHOT publicado não carrega o `pos-boletas.js` — este módulo vai
     para o ar e aquele não (ver a allowlist em snapshot/pipeline.py). */
  if (typeof loadBoletas === 'function' && typeof BOLETAS_TAB_ID !== 'undefined'
      && !posDataByTab[BOLETAS_TAB_ID]) {
    loadBoletas({ background: true });
  }
}

/* ── 2ª ONDA: as seções de câmbio da aba do PAbinader ──────────────────────────────────
   Refaz o MESMO `/reference` com `fx_from_deals=true` e substitui o cache da aba. O que
   muda no payload é só a metade FX (posição vinda das boletas do Sophis, com as duas pernas
   do par) — as duas fontes foram aferidas idênticas em 6 datas, então o re-render de Posição
   e PnL não mexe em número nenhum; ele existe para as linhas de CAIXA da rolagem, que o
   JRS/JDS não carrega, aparecerem quando os filtros permitirem.

   ⚠️ **`fresh` NUNCA é repassado.** A 1ª onda acabou de buscar os preços ao vivo e encheu o
   cache TTL do `bbg.py` (10s, `positions/market.py`); pedir ao vivo de novo 1,5s depois
   dobraria o round-trip com a Bloomberg para obter o MESMO preço — e faria as duas ondas
   discordarem por um tick, o que na tela leria como erro de conta.

   Guarda de data: se a "Data ref"/"Forçar D-1" mudou enquanto a query rodava, a resposta é
   DESCARTADA — servir câmbio de uma data sobre a posição de outra é o pior resultado. */
const _fxDealsInFlight = new Set();
/* Abas cuja 2ª onda falhou na última tentativa — a coluna Check RF do câmbio então volta ao
   veredito da 1ª, em vez de ficar em "…" para sempre (ver pos-fundtables.js). */
const _fxDealsFailed = new Set();

async function loadFxDealsForTab(tabId) {
  const tab = TRADER_TABS.find(t => t.id === tabId);
  if (!tab?.fxFromDeals || _fxDealsInFlight.has(tabId)) return;
  const sigAtStart = _currentDateSig();
  _fxDealsInFlight.add(tabId);
  PosBusy.on(`fxlegs:${tabId}`);
  try {
    const params = new URLSearchParams({ trader: tab.trader, fx_from_deals: 'true' });
    const refDate = document.getElementById('refDate').value;
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (!tab.useGroups) params.set('use_groups', 'false');
    // Mesmo modo de USD/BRL da 1ª onda — as pernas por moeda saem convertidas na mesma régua.
    applyUsdbrlParam(params);

    const data = await (await fetch(`${API_BASE}/api/positions/reference?${params}`)).json();
    if (_currentDateSig() !== sigAtStart) return;
    if (data.error) throw new Error(data.error);   // cai no catch: libera o "…" da coluna

    // ⚠️ Cache PRÓPRIO (`fxDealsByTab`), e NÃO o `posDataByTab`: a tabela de Posição e o PnL
    // desta aba são os de sempre (JRS D-1 × JDS) e não podem ser reescritos por esta onda.
    // A 1ª versão substituía o payload da aba — o que trocava a fonte da tabela principal,
    // que é justamente o que a mesa NÃO quer.
    fxDealsByTab[tabId] = data;
    _fxDealsFailed.delete(tabId);
    // pinta SÓ a seção de câmbio + a conferência (pos-fxlegs.js, fora do snapshot)
    if (typeof renderFxSectionsForTab === 'function') renderFxSectionsForTab(tabId);
    /* ⭐ E repinta a Posição quando a 2ª onda traz o check por moeda CONTRATUAL (01/12/2026):
       a coluna Check RF do câmbio passa a lê-lo (`rfSleeveCfg`), e sem repintar ela ficaria
       com o veredito da 1ª onda — que trata o caixa das rolagens como exposição na moeda. */
    if (data?.rf_sleeve?.ccy_checks && posDataByTab[tabId]?.rows) {
      renderSectionsForTab(tabId, posDataByTab[tabId].rows);
      if (typeof renderWdoUcToggle === 'function') renderWdoUcToggle(tabId);
    }
  } catch (e) {
    // Posição e PnL já estão na tela e seguem válidos — o erro é SÓ do câmbio. Mas as duas
    // seções podem estar com a tabela da carga ANTERIOR (outra data, outro trader), e o véu
    // saindo por cima dela a deixaria parecendo atual. Melhor dizer que não carregou.
    console.warn('câmbio (boletas do Sophis) falhou:', e);
    // A coluna Check RF do câmbio estava em "…" esperando esta onda: sem ela, volta ao
    // veredito da 1ª — repinta a Posição para a célula sair do estado de espera.
    _fxDealsFailed.add(tabId);
    if (posDataByTab[tabId]?.rows) renderSectionsForTab(tabId, posDataByTab[tabId].rows);
    for (const id of [`fxCcyContainer-${tabId}`, `fxFutContainer-${tabId}`, `fxTieout-${tabId}`]) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    }
    const el = document.getElementById(`fxCcyContainer-${tabId}`);
    if (el) el.innerHTML = '<div class="card no-data">Câmbio não carregou (boletas do Sophis) — '
      + 'clique no ⟳ do título da seção para tentar de novo.</div>';
  } finally {
    PosBusy.off(`fxlegs:${tabId}`);
    _fxDealsInFlight.delete(tabId);
  }
}

/* ── 2ª ONDA do PnL: saldo de câmbio por moeda (todas as abas de trader) ────────────────
   O MESMO `/reference` com `fx_saldos=true` (pernas de abertura do Sophis + curva de cada moeda
   contra o dólar — positions/fx_saldos.py). Só o bloco `fx_saldos` é guardado: a tabela de
   Posição e as linhas seguem as da 1ª onda (a mesa pediu a posição primeiro, o PnL depois).
   ⚠️ `fresh` nunca é repassado (a 1ª onda acabou de buscar os preços — ver `loadFxDealsForTab`).
   Guarda de data E de trader: resposta de outra "Data ref"/"Forçar D-1" ou de outro trader do
   dropdown (aba `pabinader` = PAbinader · LAguiar) é descartada; o cache guarda os dois.
   Falhou → o PnL sai na conta antiga (qtd do gerencial × Δforward) e o quadro por moeda avisa. */
function _fxSaldosEmVoo(tabId) {
  const tab = TRADER_TABS.find(t => t.id === tabId);
  return !!tab && _fxSaldosInFlight.has(`${tabId}|${tab.trader}`);
}
function _fxSaldosValido(tabId) {          // bloco da 2ª onda é desta data e deste trader
  const tab = TRADER_TABS.find(t => t.id === tabId), c = fxSaldosByTab[tabId];
  return !!(tab && c && c.sig === _currentDateSig() && c.trader === tab.trader);
}
async function loadFxSaldosForTab(tabId) {
  const tab = TRADER_TABS.find(t => t.id === tabId);
  if (!tab || _fxSaldosEmVoo(tabId)) return;
  const sig = _currentDateSig();
  const trader = tab.trader;
  const voo = `${tabId}|${trader}`;
  _fxSaldosInFlight.add(voo);
  if (typeof PosBusy !== 'undefined') PosBusy.on(`fxsaldos:${tabId}`);
  try {
    const params = new URLSearchParams({ trader, fx_saldos: 'true' });
    const refDate = document.getElementById('refDate').value;
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (!tab.useGroups) params.set('use_groups', 'false');
    applyUsdbrlParam(params);
    const data = await (await fetch(`${API_BASE}/api/positions/reference?${params}`)).json();
    if (_currentDateSig() !== sig || tab.trader !== trader) return;
    if (data.error) throw new Error(data.error);
    const blk = data.fx_saldos;
    if (!blk || blk.erro) throw new Error(blk?.erro || 'payload sem o bloco fx_saldos');
    fxSaldosByTab[tabId] = { sig, trader, data: blk };
    _fxSaldosFailed.delete(tabId);
  } catch (e) {
    console.warn('PnL de câmbio por saldo (2ª onda) falhou:', e);
    _fxSaldosFailed.add(tabId);
  } finally {
    _fxSaldosInFlight.delete(voo);
    if (typeof PosBusy !== 'undefined') PosBusy.off(`fxsaldos:${tabId}`);
    if (_currentDateSig() === sig && tab.trader === trader) {
      if (typeof _pnlRendered !== 'undefined') _pnlRendered.delete(tabId);   // mantém ocultas
      if (typeof loadPnlForTab === 'function') loadPnlForTab(tabId);
    }
  }
}

/* Prefetch silencioso das demais abas de trader (após a ativa carregar) para
   troca de aba instantânea. Sequencial p/ não saturar o backend; usa o cache. */
async function prefetchOtherTabs() {
  for (const tab of TRADER_TABS) {
    if (tab.id === activeTraderTab) continue;
    if (posDataByTab[tab.id] || _posInFlight.has(tab.id)) continue;
    try { await loadPositionsForTab(tab.id, { background: true }); }
    catch { /* prefetch é best-effort */ }
  }
}

function renderSectionsForTab(tabId, allRows) {
  // ☠️ Carimba a aba que está sendo DESENHADA (ver `currentRenderTab`, pos-helpers.js): no
  // prefetch esta função monta o DOM de uma aba que NÃO é a ativa, e quem ler
  // `activeTraderTab` lá dentro decide pela aba errada — e fica errado para sempre, porque
  // abrir uma aba já carregada não re-renderiza.
  if (typeof setRenderingTab === 'function') setRenderingTab(tabId);
  try {
    return _renderSectionsForTab(tabId, allRows);
  } finally {
    if (typeof setRenderingTab === 'function') setRenderingTab(null);
  }
}

function _renderSectionsForTab(tabId, allRows) {
  const tab        = TRADER_TABS.find(t => t.id === tabId);
  const tabFilters = FILTERS.filter(f => (tab?.filters ?? []).includes(f.id) && activeFilters.has(f.id));
  const filterRows = rows => rows.filter(r => tabFilters.every(f => f.fn(r)));
  const data       = posDataByTab[tabId];
  const displayRows = wdoUcAggregated.has(tabId) ? applyWdoUcAggregation(allRows) : allRows;
  const sections   = sectionsFor(tabId, displayRows);   // pos-format.js (fonte única)
  const container  = document.getElementById(`posContainer-${tabId}`);
  // Container do card COLAPSADO de MM Prev, que vive no FIM da aba (ver o comentário de
  // ordem em positions.html). Ausente no snapshot estático (snapshot/viewer/index.html só
  // declara #posContainer-*) → cai de volta no container principal e nada muda lá.
  const prevContainer = document.getElementById(`posPrevContainer-${tabId}`);
  const navMap     = data?.traders ?? {};

  /* ☠️ ABRIGA a caixa de linha simulada ANTES de qualquer reescrita de `innerHTML` daqui
     para baixo. Ela mora dentro do card (pedido da mesa, 13/11/2026) e o `innerHTML` do
     container APAGA a subárvore: sem isto o `#simTool` deixa de existir no 1º re-render,
     levando junto o que a mesa digitou. O `simSync()` no fim a traz de volta.
     ⚠️ Tem de ficar aqui no topo, não só antes do `innerHTML` final: há dois early-returns
     ("erro do payload" e "não há posição") que também reescrevem o container. */
  if (typeof simStash === 'function') simStash();

  const hasFundBreak  = tabId === 'portfoliorf' && !!(data?.fund_rows?.length);
  /* ── Sleeve de RF (out/2026) — o book de outro trader dentro do veículo do RF ──────
     As linhas dele NUNCA se somam às do trader da aba — `trader` é chave em `_AGG_KEYS`, então
     elas já chegam como linhas próprias. O que muda é ONDE elas são desenhadas:

     • **Na aba de quem RECEBE** (PortfolioRF) vão para a MESMA tabela principal, intercaladas
       por área/instrumento com as do PortfolioRF (pedido da mesa, 08/10/2026 — antes era um
       card à parte). É assim que o USD/MXN do RF e o do Abinader ficam um embaixo do outro,
       que é a leitura que se quer; cada linha leva um selo com o dono. Os dois checks vão
       para a tabela AUXILIAR da direita, alinhada linha a linha com a principal.
     • **Na aba de quem BOLETA** (o próprio trader do sleeve) seguem em card próprio: lá elas
       são um veículo à parte do book de MM dele, e a auxiliar da direita já está alinhada à
       tabela de MM (é onde vive o check de 30% do Prev, com as colunas do RF ao lado). */
  /* ⭐ Pelo `rfSleeveCfg`, não `data.rf_sleeve` cru (01/12/2026): é ele que troca o check por
     MOEDA pelo da 2ª onda (pernas contratuais). Lendo o cru, o card "Exposição por moeda"
     ficava com o atalho por quantidade — o caixa das rolagens como exposição na moeda —
     enquanto a coluna Check RF ao lado já usava o contratual. */
  const rfCfg = (data?.rf_sleeve && typeof rfSleeveCfg === 'function'
                 && posDataByTab[tabId] === data)
    ? rfSleeveCfg(tabId) : (data?.rf_sleeve ?? null);
  const rfGroupId     = rfGroupIdFor(data);                      // pos-format.js
  const rfMergeInto   = rfMergeTraderFor(tabId);                 // pos-format.js
  const rfRowsMerged  = rfMergeInto ? displayRows.filter(r => r.group === rfGroupId) : [];
  const sectionRows   = s => sectionRowsFor(tabId, s, displayRows);
  const navDate       = data?.nav_date;
  const pnlNavDate    = data?.portfoliorf_nav_date ?? navDate;
  const openingDate   = data?.opening_date;

  /* ⭐ **Card de largura cheia** (11/12/2026, pedido do JLeon: "o card branco preenchido na tela toda,
     sem depender do conteúdo"): o container é block-level (`flex`) e os cards esticam até a borda
     direita da aba; a tabela continua `width:auto`, alinhada à esquerda DENTRO do card. O "⎘ Copiar"
     não muda: o alvo dele é o `.section-copy-target`, que segue `fit-content` (do tamanho da tabela).
     Antes era `inline-flex` (encolhe até o conteúdo) e cada card saía de uma largura. */
  container.style.display       = 'flex';
  container.style.flexDirection = 'column';
  /* ☠️ **A TRAVA DE LARGURA DA ABA** (09/10/2026). `inline-flex` é shrink-to-fit: a largura
     do container é a do card MAIS LARGO, sem teto — então qualquer tabela que cresça empurra
     a PÁGINA INTEIRA para a direita e a mesa passa a rolar de lado para ler o fim da linha.
     Foi o que aconteceu quando as colunas do sleeve de RF entraram (medido na aba do
     PAbinader a 1920px: 1.893px de conteúdo para 1.782px de área útil).
     ⚠️ O teto é `max-width`, não `width`: o shrink-to-fit continua valendo abaixo dele (é
     dele que a tabela `width:auto` e o alvo `fit-content` do "⎘ Copiar" dependem — ver o
     comentário do `.jgp-tbl` em positions-v2.css). E é ELE que faz o par de tabelas da seção
     saber que não cabe: sem teto, a linha flex é tão larga quanto quiser e `flex-wrap`
     nunca dispara. */
  container.style.maxWidth      = '100%';
  // ⚠️ `flex` + `align-items:flex-start`, NÃO o `inline-flex` do container principal: os dois
  // blocos do fim da aba são IRMÃOS adjacentes, e dois inline-flex caem na MESMA linha —
  // medido, o card de detalhe do PnL e o de MM Prev nasciam lado a lado. Block-level dá uma
  // linha a cada um, e o `flex-start` mantém o card encolhendo até o conteúdo (o mesmo
  // shrink-to-fit que o inline-flex dava, e de que a tabela `width:auto` depende).
  if (prevContainer) {
    prevContainer.style.display       = 'flex';
    prevContainer.style.flexDirection = 'column';
    prevContainer.style.alignItems    = 'stretch';   // card de largura cheia (ver acima)
    prevContainer.innerHTML           = '';   // trader sem MM Prev não deixa card velho no fim
  }

  // Seções de CÂMBIO da aba do PAbinader (pos-fxlegs.js). ANTES do early return de "sem
  // posição": elas moram em containers próprios e, se ficassem depois, uma aba que zerou
  // deixaria a tabela de moedas do render anterior na tela, mentindo.
  // `typeof` porque o snapshot estático não carrega o pos-fxlegs.js.
  if (typeof renderFxSectionsForTab === 'function') renderFxSectionsForTab(tabId);

  /* ⚰️ Aqui ficava o painel de DERIVA DO ALVO do sleeve de RF (`renderRfTargetBanner`), que
     propunha trocar a constante do alvo quando os NAVs andassem. Saiu em 05/11/2026, quando o
     alvo passou a ser DERIVADO dos NAVs a cada request — não há mais o que trocar; ver o ⚰️
     em pos-fundtables.js. O que roda daqui para baixo são os ALERTAS (container ACIMA da
     Posição) e o painel de REGRAS (container DEPOIS dela).
     ⚠️ Os dois são montados ANTES do early return de "sem posição" e sem depender de
     `rfCfg.n_rows`: as regras são sobre os NAVs, e o estado em que elas mais importam é
     justamente o de zero linha boletada (antes da 1ª boleta, ou num dia parado), quando a
     mesa pergunta se a proporção ainda vale. */
  /* ⛔ Alerta de ESCOPO primeiro — posição que não deveria existir vem antes de qualquer
     conversa sobre proporção. Silencioso quando não há nada fora. */
  /* ⛔ E antes de tudo o DÓLAR NO FUNDO ERRADO (29/10/2026): dólar direcional só pode estar
     no fundo que tem câmbio no mandato, e quantidade dele no Juros Local é posição no fundo
     errado — não desvio de rateio. Fica no topo, e não só na célula da auxiliar, porque a
     auxiliar pode estar filtrada ou a seção pode estar no modo "por fundo". Silencioso
     quando não há nada fora. Ver `renderDolarFundoAlerta` (pos-fundtables.js). */
  /* ⛔ E o ESCOPO POR FUNDO (30/10/2026), do mesmo naipe: com o `Juros Global` na aba, que
     só opera juros, câmbio ali — e bolsa em qualquer um dos três — é posição que não
     deveria existir. Vem logo depois do dólar porque o backend já tira daqui o que a faixa
     do dólar cobre: as duas nunca falam da mesma linha. Ver `renderPrfEscopoAlerta`. */
  /* ⭐ **As REGRAS saem da seção 01 e vão para ANTES dela** (03/11/2026, pedido da mesa:
     *"mostre as regras antes da seção da posição, e não dentro"*). Elas não são parte da
     Posição — são o contrato dos fundos, pano de fundo de todas as seções da aba —, e dentro
     da 01 se liam como se fossem. Container próprio no HTML, fora de qualquer `h2.jgp-sec`,
     para não mexer na numeração do `editorial.js`.
     ⚠️ Os ALERTAS continuam onde estavam: eles são sobre as LINHAS da posição (dólar no
     fundo errado, posição fora do mandato), então o lugar deles é em cima da tabela que os
     originou. A separação é essa — regra acima da seção, alerta dentro dela.
     ⚠️ Sem o container (a aba do próprio trader de MM, o snapshot estático) o painel volta
     para o fluxo antigo, junto dos alertas — é o fallback, não um 2º layout a manter. */
  const _regrasHtml = (typeof renderRfRegrasPanel === 'function')
    ? renderRfRegrasPanel(data, rfCfg) : '';
  const _regrasEl = document.getElementById(`rfRegrasContainer-${tabId}`);
  if (_regrasEl) _regrasEl.innerHTML = _regrasHtml;

  /* ── ALERTAS — o único conteúdo ACIMA da Posição (05/11/2026, pedido da mesa) ──────
     *"acima da posição, só quero que você destaque os ERROS, quando houver, de forma bem
     chamativa"*. Eles iam no meio do `posContainer`, abaixo do título e da barra de filtros,
     e disputavam o topo com o painel de REGRAS — que agora desceu para depois da Posição.
     ⭐ **Silêncio é o estado normal**: sem erro nada é renderizado e a aba abre direto na
     Posição. É isso que autoriza o tom alto quando algo aparece — faixa que sai todo dia
     ensina a mesa a pular. */
  const rfAlertas = ((typeof renderDolarFundoAlerta === 'function' && hasFundBreak)
                      ? renderDolarFundoAlerta(data, displayRows) : '')
    + ((typeof renderPrfEscopoAlerta === 'function') ? renderPrfEscopoAlerta(data) : '')
    // ⚠️ Boleta na área errada: DEPOIS do mandato, porque é menos grave — lá a posição
    // não pode existir no fundo; aqui ela pode, só está lançada no lugar errado.
    + ((typeof renderPrfAreaDivergenteAlerta === 'function') ? renderPrfAreaDivergenteAlerta(data) : '')
    + ((typeof renderRfEscopoAlerta === 'function') ? renderRfEscopoAlerta(rfCfg) : '');

  const _alertEl = document.getElementById(`rfAlertContainer-${tabId}`);
  if (_alertEl) _alertEl.innerHTML = rfAlertas;

  /* ⚠️ FALLBACK, não 2º layout: sem os containers dedicados (aba do próprio trader de MM,
     snapshot estático) tudo volta ao fluxo antigo, dentro do `posContainer`. */
  const rfBanner = (_alertEl ? '' : rfAlertas)
    + ((_regrasEl && _regrasHtml) ? ''
        : (typeof renderRfRegrasPanel === 'function') ? (renderRfRegrasPanel(data, rfCfg) || '') : '');
  /* Check do câmbio LINEAR, por moeda. Vai no FIM da aba e COLAPSADO (pedido da mesa):
     a leitura do dia a dia é a tabela de posição. O veredito fica no título do card, que
     continua visível fechado — ver `renderRfCcyCheck`. */
  const rfCcy    = (typeof renderRfCcyCheck === 'function') ? renderRfCcyCheck(rfCfg, tabId) : '';

  if (!sections.length) {
    /* ⚠️ A faixa do que FALTA sai aqui também — e é justamente aqui que ela mais diz: aba
       sem nenhuma linha com o book de MM cheio é o caso extremo de "o RF não espelhou". */
    const _falt0 = (typeof renderRfFaltantes === 'function')
      ? renderRfFaltantes(data, displayRows) : '';
    container.innerHTML = rfBanner + '<div class="card no-data">Não há posição para este trader.</div>'
      + _falt0 + rfCcy;
    return;
  }

  // Dois destinos: o card de MM Prev vai para #posPrevContainer-* (fim da aba) e o resto
  // fica no #posContainer-*. Sem `prevContainer` (snapshot) tudo volta a sair junto, na
  // ordem do GROUP_ORDER — que é o comportamento antigo.
  const prevCards = [];
  const mainCards = [];
  /* ⭐ O "+" de adicionar ativo e a caixa de linha simulada vivem no 1º card de Posição
     (13/11/2026, pedido da mesa) — ver `_simToolsHtml` e a realocação do `#simTool` abaixo.
     Só no PRIMEIRO: a ferramenta é da ABA (ela tem um <select> de grupo), e repeti-la em cada
     card de grupo daria N botões abrindo a MESMA caixa. */
  let simPosto = false;
  sections.forEach((s, _i) => {
    const isRfSleeve = s.group === rfGroupId;
    // ☠️ O NAV do card do sleeve NÃO é o do trader (o `navMap` traria o NAV de MM dele, ~2×
    // maior) nem o do veículo (duas ordens de grandeza menor): é o do FUNDO que detém o veículo,
    // o mesmo denominador que o backend usou no #PL daquelas linhas. Ver funds.RF_SLEEVE_*.
    /* ⭐ **As bases de #PL desta seção, lidas das LINHAS** (24/11/2026) — ver
       `rfSleeveBasesDe`. Com dois veículos a seção do sleeve mistura denominadores (câmbio só
       no `-N`; juros nos dois), e o `rfCfg.nav` é só o de REFERÊNCIA. */
    const _slvBases = isRfSleeve && typeof rfSleeveBasesDe === 'function'
      ? rfSleeveBasesDe(sectionRows(s)) : [];
    const nav      = isRfSleeve
      ? (_slvBases.length === 1 ? _slvBases[0].nav : (_slvBases.length ? null : (rfCfg?.nav ?? null)))
      : navMap[s.trader];
    const effDate  = isRfSleeve ? (rfCfg?.nav_date ?? null)
                                : (tabId === 'portfoliorf' ? pnlNavDate : navDate);
    /* O NAV do título é o do trader da aba. As linhas do sleeve têm o do fundo que detém o
       veículo — isso é dito onde o número aparece (chip da tira NET e hover da linha), não
       num ⓘ solto no título, que não dizia de que se tratava. */
    const navStr   = fmtNav(nav, effDate, openingDate);
    const isMmPrev = s.group === 'MM Prev';
    const hasAlloc = s.group === 'MM' && displayRows.some(r =>
      (r.group === 'MM Prev' || r.group === rfGroupId) && r.trader === s.trader);
    const titleId  = hasAlloc ? `id="sec_title_${s.trader.replace(/[^a-zA-Z0-9]/g,'_')}_MM"` : '';
    const bodyWrapId = `mmPrev_wrap_${s.trader.replace(/[^a-zA-Z0-9]/g,'_')}`;
    const hasFund  = hasFundBreak && s.group === 'Todos';
    /* Legenda do fundo azul: só na seção que DE FATO recebeu linhas do sleeve — o card de
       MM Prev e as seções sem mescla não têm linha azul a explicar. */
    const temSleeveAqui = !!rfMergeInto && !isRfSleeve
                       && sectionRows(s).some(r => r.group === rfGroupId);
    const donoSleeve = (rfCfg?.traders ?? []).join(' · ') || 'sleeve de RF';
    /* ⚠️ `typeof` porque o SNAPSHOT publicado carrega este módulo SEM o pos-simular.js: lá o
       botão não pode nascer (ele chamaria uma função inexistente e, num script clássico, o
       clique só daria ReferenceError no console depois de a mesa já ter clicado). */
    const simAqui = !simPosto && !isMmPrev && typeof toggleSimBox === 'function';

    if (isMmPrev) {
      (prevContainer ? prevCards : mainCards).push(`
      <div class="card">
        <div style="cursor:pointer;user-select:none" onclick="(function(btn,wrap){
          var open=wrap.style.display!=='none';
          wrap.style.display=open?'none':'';
          btn.textContent=open?'▶':'▼';
        })(this.querySelector('.mmPrevArrow'),document.getElementById('${bodyWrapId}'))">
          <div class="section-title" style="padding:8px 0 8px 0;display:flex;align-items:baseline;gap:16px">
            <span>MM Prev <span style="font-weight:400;color:var(--text-muted);font-size:13px">— ${s.trader}</span></span>
            ${navStr ? `<span style="font-weight:400;color:var(--text-muted);font-size:12px">${navStr}</span>` : ''}
            <button class="btn" id="${sectionRestoreId(s)}" style="padding:2px 10px;font-size:12px;background:var(--red);color:#fff;display:none"
                    onclick="event.stopPropagation();restoreHiddenInSection('${sectionBodyId(s)}')"
                    title="Traz de volta as linhas ocultas DESTA tabela (pelo ✕ de linha). Só esta seção."></button>
            <span class="mmPrevArrow" style="margin-left:auto;font-size:13px;color:var(--text-muted)">▶</span>
          </div>
        </div>
        <div id="${bodyWrapId}" style="display:none">
          <table class="data-table" style="white-space:nowrap;width:auto">
            ${thead()}
            <tbody id="${sectionBodyId(s)}"></tbody>
          </table>
        </div>
      </div>`);
      return;
    }

    /* Card da seção: título → tira "NET por grupo de ativo" (`renderNetSummary`, pos-render.js)
       → tabela. A tira vive DENTRO do `.section-copy-target`, então **entra no print** do
       "⎘ Copiar" junto com a tabela (pedido da mesa, set/2026 — antes ficava abaixo e fora).
       ☠️ É por isso que ela leva `.net-summary { width: 0; min-width: 100% }` (positions-v2.css):
       o alvo do print é `width: fit-content`, e uma tira mais larga que a tabela DITARIA o
       `fit-content` do pai — a imagem sairia com faixa branca morta à direita e a tira nunca
       quebraria de linha. É a mesma trava do `.jgp-tbl-note`, pelo mesmo motivo. */
    /* ── Rótulos do cabeçalho do sleeve (24/11/2026) ────────────────────────────────
       Nomeiam o que a SEÇÃO contém, não a config de referência — ver `rfSleeveVeiculosDe`.
       ⚠️ Sem linha nenhuma (seção vazia por filtro) cai no veículo de referência, que é o
       comportamento anterior: é melhor nomear um do que nomear nenhum. */
    const _slvVeics = isRfSleeve && typeof rfSleeveVeiculosDe === 'function'
      ? rfSleeveVeiculosDe(sectionRows(s), rfCfg) : [];
    const _slvLista = (_slvVeics.length ? _slvVeics : [rfCfg?.fund]).filter(Boolean);
    const _slvCurto = v => String(v).replace(/^JGP /, '');
    /* ⭐ **Prefixo comum sai UMA vez** (24/11/2026): com dois veículos o título imprimia
       "via Offshore Segregated Portfolio-N · Offshore Segregated Portfolio-I" — 58 chars para
       dizer que a diferença é uma letra. O nome inteiro fica no hover, com o dono de cada um.
       ⚠️ Só colapsa quando os nomes de fato compartilham o prefixo até o hífen final; veículo
       de outra família sai inteiro, em vez de virar um sufixo sem contexto. */
    const _slvVeicTxt = (() => {
      const curtos = _slvLista.map(_slvCurto);
      if (curtos.length < 2) return curtos.join('') || '—';
      const base = curtos[0].replace(/-[A-Za-z0-9]+$/, '');
      return curtos.every(c => c.startsWith(base + '-'))
        ? base + curtos.map(c => c.slice(base.length)).join(' · ')
        : curtos.join(' · ');
    })();
    const _slvDono = v => (rfCfg?.owner_label_by_fund || {})[v] || 'dono não cadastrado';
    const _slvVeicTip = !isRfSleeve ? '' : [
      /* ⚠️ Na aba do PRÓPRIO dono a frase era circular — "boletada pelo PAbinader … separadas
         das do PAbinader". O que elas são separadas ali é do book de MM dele. */
      `Posição boletada pelo ${s.trader} dentro ${_slvLista.length > 1 ? 'dos veículos' : 'do veículo'}`
        + ` de RF. Linhas SEPARADAS d${s.trader === (tab?.trader ?? '') ? 'o book de MM dele'
            : `as do ${tab?.trader ?? 'book da aba'}`} — não somam.`,
      ..._slvLista.map(v => `  · ${_slvCurto(v)}  →  ${_slvDono(v)}`),
      ...(_slvLista.length > 1
        ? ['Linha de JUROS espelha nos dois veículos; CÂMBIO só no Juros e Moeda — por isso o'
           + ' veículo varia dentro da mesma seção.']
        : []),
    ].join('\n');
    /* ☠️ **Com mais de uma base o título NÃO imprime um NAV** — ele afirmaria um denominador
       errado para parte das linhas (em 24/11/2026: 26,35 MM nas 5 de câmbio e 34,82 MM nas 2
       de juros, que somam os dois donos). O número de cada linha segue no hover dela e no
       chip da tira NET, que é onde ele vale. */
    const _slvNavAlt = (isRfSleeve && _slvBases.length > 1)
      ? `NAV: ${_slvBases.length} bases` : '';
    const _slvNavTip = !isRfSleeve ? '' : (_slvBases.length > 1
      ? ['As linhas desta seção têm DENOMINADORES DIFERENTES — cada uma é dividida pelo NAV'
         + ' dos fundos cujo(s) veículo(s) ela toca:',
         ..._slvBases.map(b => `  · ${b.dono || '—'}: US$ `
           + `${Math.round(b.nav).toLocaleString('pt-BR')}  (${b.n} linha${b.n > 1 ? 's' : ''})`),
         'Por isso o título não afirma um NAV só. O de cada linha está no hover dela.',
        ].join('\n')
      : `NAV do fundo que detém o veículo (${_slvBases[0]?.dono || rfCfg?.nav_fund_label
          || rfCfg?.nav_fund || '—'}) — é ele o denominador do #PL destas linhas, não o NAV do`
        + ' veículo.');

    if (simAqui) simPosto = true;
    mainCards.push(`
    ${hasFund && typeof fundSplitBarHtml === 'function'
        ? fundSplitBarHtml(tabId,
            fundSplitOn(tabId) ? 'Posição por fundo' : 'Posição consolidada',
            typeof fundSplitWarnHtml === 'function' ? fundSplitWarnHtml(tabId, s, data) : '')
        : ''}
    <div class="card">
      ${simAqui ? `<!-- Host da caixa de linha simulada. A caixa e REALOCADA para ca (o no vive
           no positions.html), nunca recriada: este innerHTML e reescrito a cada render e a
           destruiria, perdendo o que o usuario tivesse digitado.
           FORA do .section-copy-target de proposito: aquele alvo e width:fit-content para
           medir a TABELA, e a caixa (width:max-content, ~700px) passaria a DITAR a largura do
           print — a mesma armadilha do .jgp-tbl-note e da .net-summary.
           (Sem crase neste comentario: ele vive dentro de um template literal.) -->
      <div class="sim-host" data-html2canvas-ignore="true"></div>` : ''}
      <!-- Par principal + auxiliar. ⭐ flex-wrap:wrap + flex-shrink:0 nos dois:
           quando não couberem lado a lado, a auxiliar DESCE INTEIRA para baixo da principal
           em vez de a página rolar de lado. O flex-shrink:0 é o que garante isso — sem ele
           o flex ESPREME as duas antes de quebrar, e a tabela principal (cujas células
           podem quebrar linha) viraria um acordeão de nomes de instrumento picotados.
           ⛔ Nada de overflow-x:auto aqui: virar container de rolagem CLIPA os tooltips
           (td[data-bbg]:hover::after sobe por cima da célula) — a tela inteira depende
           deles. O alinhamento linha a linha da auxiliar se desfaz sozinho quando ela
           quebra: o _alignAuxTables mede (topo da 1a linha − topo do outer), que fica
           negativo, e o Math.max(0, ...) zera o espaçador.
           Gap 40px → 24px: 16px a menos de estouro de graça.
           (Sem crase neste comentário: ele vive dentro de um template literal.) -->
      <div style="display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap">
        <div class="section-copy-target" style="flex-shrink:0">
          <div class="section-title" ${titleId} style="padding:8px 0 10px 0;display:flex;align-items:baseline;gap:16px">
            <span>${s.group} <span style="font-weight:400;color:var(--text-muted);font-size:13px">— ${s.trader}</span>${
              isRfSleeve ? `<span style="font-weight:400;color:var(--text-muted);font-size:11px" title="${_escHtml(_slvVeicTip)}">&nbsp;· via ${_slvVeicTxt}</span>` : ''}</span>
            ${(navStr || _slvNavAlt) ? `<span style="font-weight:400;color:var(--text-muted);font-size:12px">${navStr || _slvNavAlt}${
              isRfSleeve ? ` <span title="${_escHtml(_slvNavTip)}">ⓘ</span>` : ''}</span>` : ''}
            <!-- Ferramentas do card, SEMPRE encostadas à direita: o margin-left:auto fica no GRUPO,
                 não num botão — os dois primeiros alternam display:none, e com o auto num deles o
                 que sobrava ficava solto no meio do título (era o sintoma reportado pela mesa).
                 (Sem crase neste comentário: ele vive dentro de um template literal.) -->
            <span class="sec-tools" data-html2canvas-ignore="true" style="margin-left:auto;display:inline-flex;gap:6px;align-items:center">
            <button class="btn" id="${sectionRestoreId(s)}"
                    style="padding:2px 10px;font-size:12px;background:var(--red);color:#fff;display:none"
                    onclick="restoreHiddenInSection('${sectionBodyId(s)}')"
                    title="Traz de volta as linhas ocultas DESTA tabela (pelo ✕ de linha ou pelo ✕ Ocultar zeradas). Só esta seção."></button>
            <button class="btn btn-secondary" id="${sectionHideZeroId(s)}"
                    style="padding:2px 10px;font-size:12px;display:none"
                    onclick="hideZeroRowsInSection('${sectionBodyId(s)}')"
                    title="Oculta, de uma vez, as linhas DESTA tabela cuja quantidade FINAL é zero (posição zerada no dia ou que já veio zerada).&#10;É a mesma ferramenta do ✕ de cada linha — o ↩ Restaurar ocultas traz tudo de volta.&#10;Linha simulada não entra."></button>
            <!-- A troca de modo NAO mora aqui: ela e a tira acima do card
                 (fundSplitBarHtml), igual nos dois modos. Dentro do sec-tools ela ficava
                 DENTRO do branco no consolidado e FORA no por fundo, pulando de lugar a cada
                 clique. Aqui so ficam as ferramentas DESTA tabela.
                 (Sem crase neste comentario: ele vive dentro de um template literal.) -->
            ${simAqui ? `<!-- ⭐ "+" de ADICIONAR ATIVO (linha simulada). Veio da toolbar em
                 13/11/2026: ela ficava a dois cards de distância da tabela que a ferramenta
                 altera. Fica ANTES do Copiar porque é ação de edição, não de saída.
                 ☠ CLASSE, nunca id: este render roda para TODA aba (o prefetch monta o DOM
                 das outras em background), então um id aqui vira DUPLICADO — medido, 2 com
                 duas abas carregadas e 5 com todas. É a mesma lição do id do card por moeda.
                 Quem sincroniza os dois (disabled, grupos, contador) e REALOCA a caixa para a
                 aba ATIVA e o simSync, chamado no fim deste render e na troca de aba.
                 (Sem crase neste comentario: ele vive dentro de um template literal.) -->
            <button class="btn btn-secondary sim-toggle" onclick="toggleSimBox()"
                    title="Adicionar um ativo nesta tabela como linha SIMULADA (posição hipotética a partir de um ticker Bloomberg). Não altera o Oracle e some ao recarregar a página."
                    style="padding:2px 9px;font-size:13px;line-height:1.1">+</button>
            <span class="filter-chip on sim-clear" onclick="clearSimRows()"
                  title="Remove todas as linhas simuladas desta aba" style="display:none;cursor:pointer"></span>` : ''}
            <button class="btn btn-secondary" style="padding:2px 10px;font-size:12px" onclick="copyCardImage(this)">⎘ Copiar</button>
            </span>
          </div>
          ${POS_NET_TABS.has(tabId) ? `<div class="net-summary" id="${sectionNetId(s)}"></div>` : ''}
          <table class="data-table" style="white-space:nowrap;width:auto">
            ${thead()}
            <tbody id="${sectionBodyId(s)}"></tbody>
          </table>
          ${temSleeveAqui ? `<!-- ⭐ Legenda do fundo azul (05/11/2026, pedido da mesa). A linha
               do sleeve já tem selo do dono NELA, mas a tira de cor é o que se vê de longe e
               nada dizia o que ela significa.
               ⚠ **Fora do print** (data-html2canvas-ignore), por pedido: a imagem vai para
               quem já sabe de quem é o livro, e a nota comeria altura em toda cópia.
               ⚠ width:0 + min-width:100% é a mesma trava do .jgp-tbl-note e da .net-summary:
               o alvo do print é fit-content, e um texto mais largo que a tabela ditaria a
               largura do pai. Aqui ele está ignorado na captura, mas a trava vale para a TELA
               (senão a nota estica o card e a auxiliar desce de linha sem precisar).
               (Sem crase neste comentário: ele vive dentro de um template literal.) -->
          <div data-html2canvas-ignore="true" style="width:0;min-width:100%;margin-top:6px;
               font-size:11px;color:var(--text-muted);white-space:normal">
            <span style="display:inline-block;width:9px;height:9px;vertical-align:middle;
                  border-left:3px solid color-mix(in srgb, var(--accent) 55%, var(--bg-card));
                  background:color-mix(in srgb, var(--accent) 4%, var(--bg-card))"></span>
            ${_escHtml(donoSleeve)} · demais linhas: ${_escHtml(tab?.trader ?? 'PortfolioRF')}
          </div>` : ''}
        </div>
        ${hasAlloc ? `<div id="alloc_outer_${s.trader.replace(/[^a-zA-Z0-9]/g,'_')}" data-html2canvas-ignore="true" style="flex-shrink:0">
          <div id="alloc_spacer_${s.trader.replace(/[^a-zA-Z0-9]/g,'_')}"></div>
          <div id="${allocCheckId(s.trader)}"></div>
        </div>` : ''}
        ${hasFund ? `<div id="fund_break_outer_portfoliorf" data-html2canvas-ignore="true">
          <div id="fund_break_spacer_portfoliorf"></div>
          <div id="fund_break_portfoliorf"></div>
        </div>` : ''}

      </div>
    </div>`);
  });

  /* ⚠ O QUE O BOOK DE MM TEM E O RF NÃO — faixa LOGO ABAIXO da tabela principal (pedido da
     mesa, 11/11/2026). Fica aqui, e não no `rfAlertas` do topo, porque acima da Posição a
     mesa só quer ERRO, e isto é divergência de alocação — ela pode ter decidido não
     espelhar. ⭐ Silêncio é o estado normal: sem nada faltando, não renderiza nada.
     ⚠️ Recebe `displayRows` (as linhas DESTA aba, sleeve incluído): quem decide se o ativo
     existe no RF é o JS, que é o único que conhece a marreta de quantidade da mesa.
     Ver `renderRfFaltantes` (pos-fundtables.js). */
  const rfFalt = (typeof renderRfFaltantes === 'function')
    ? renderRfFaltantes(data, displayRows) : '';
  /* ◦ CONFERÊNCIA do DV01 de swap contra o risco — faixa discreta, também abaixo da tabela
     (26/11/2026). ⚠️ Ao contrário do `rfFalt`, que é do PortfolioRF, esta vale em TODA aba:
     o livro de swap é de vários traders. Silêncio é o estado normal.
     Ver `renderSwapDv01Conf` (pos-fundtables.js). */
  const swapConf = (typeof renderSwapDv01Conf === 'function')
    ? renderSwapDv01Conf(data, displayRows) : '';

  container.innerHTML = rfBanner + mainCards.join('') + swapConf + rfFalt + rfCcy;
  if (prevContainer) prevContainer.innerHTML = prevCards.join('');

  /* ⭐ O "+" e o chip de simulação são nós NOVOS a cada render — é só aqui que dá para ligar
     o `disabled`, os grupos do <select> e a contagem de "⚡ N simuladas". O `simSync` também
     REALOCA a caixa (`#simTool`) para o `.sim-host` da aba ATIVA; ela é um nó só, declarado no
     positions.html, e é MOVIDA, nunca recriada: este `innerHTML` acabou de ser reescrito e uma
     caixa nascida no template seria destruída a cada filtro, ✕ de linha ou marreta — levando
     junto o que a mesa tivesse digitado. Ver `pos-simular.js`. */
  if (typeof simSync === 'function') simSync();

  for (const s of sections) {
    const rows = filterRows(sortRows(sectionRows(s)));
    /* ⭐ MODO "POR FUNDO" (pos-fundsplit.js): a MOLDURA é a mesma do consolidado — mesmo
       card, mesmo título, mesma auxiliar à direita, mesmos ids. O modo troca só o CONTEÚDO:
       o tbody ganha um bloco de linhas por fundo (com linha-cabeçalho) e a auxiliar passa a
       ser a do modo. Só a seção `Todos` do PortfolioRF, e só quando o payload traz break por
       fundo + NAV por fundo + a config das tabelas. */
    const expandido = hasFundBreak && s.group === 'Todos'
                   && typeof fundSplitOn === 'function' && fundSplitOn(tabId);
    const blocos = expandido ? renderFundSplitInline(tabId, s, data, rows) : null;
    if (!expandido) renderTable(rows, sectionBodyId(s));
    if (s.group === 'MM' && displayRows.some(r =>
        (r.group === 'MM Prev' || r.group === rfGroupId) && r.trader === s.trader)) {
      const el = document.getElementById(allocCheckId(s.trader));
      if (el) el.innerHTML = renderAllocTable(displayRows, s.trader, filterRows);
    }
    if (hasFundBreak && s.group === 'Todos') {
      const el = document.getElementById('fund_break_portfoliorf');
      // ⚠️ MESMA lista de linhas da tabela principal (sleeve incluído quando mesclado) —
      // é o que mantém as duas alinhadas linha a linha sem JS de medição.
      if (el) el.innerHTML = (expandido && typeof renderFundSplitAuxInline === 'function')
        ? renderFundSplitAuxInline(data, blocos, rfCfg,
            (typeof rfMirrorCfg === 'function') ? rfMirrorCfg(tabId) : null)
        : renderFundBreakTable(rows, data.fund_rows, data.fund_navs, filterRows,
                               data.portfoliorf_offshore_fund, rfCfg);
    }
  }

  // defer alignment: if tab is hidden (background load), getBoundingClientRect returns 0
  if (tabId === activeTraderTab) requestAnimationFrame(() => _alignAuxTables(tabId));
}

/* ── Re-render tables in place (filter toggle / row hide) ────────────────── */
// onlyKey (opcional): rowKey da linha afetada → só re-renderiza o tbody da seção dela.
// Linhas de outras seções (group/trader) não mudam ao ocultar uma linha, então
// pular o rebuild do innerHTML delas é seguro. Alloc/fund-break/opções têm
// dependência cross-section e são sempre atualizados (são tabelas pequenas).
