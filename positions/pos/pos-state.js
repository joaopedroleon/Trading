/* ── API base URL ─────────────────────────────────────────────────────────── */
const API_BASE = location.protocol === 'file:' ? 'http://localhost:8083' : '';

/* ── Trader tab config ─────────────────────────────────────────────────────
   `fxFromDeals`: a aba pede a posição de CÂMBIO pelas boletas do Sophis em vez do merge
   JRS(D-1)×JDS(D0) (`fx_from_deals=true` no /reference). É a MESMA posição — aferido
   contra o JRS em 6 datas, 0 divergências —, mas com as DUAS pernas do par, que só a
   boleta tem (a taxa contratada de cada negócio não existe no JRS). Ver
   positions/fx_sophis.py e o renderizador em pos-fxlegs.js.
   ⚠️ Só a aba `pabinader` usa — que desde out/2026 é um DROPDOWN com os dois traders de
   câmbio (PAbinader · LAguiar; `changeTabTrader`, pos-tabs.js). O id da aba não muda com o
   trader: é contrato de DOM com o pos-fxlegs.js e o PosBusy. As pernas exigem uma query a
   mais + duas tabelas próprias no DOM da aba. Ligar numa aba sem os containers
   `#fxCcyContainer-*` não quebra (o renderizador sai cedo), mas paga a query sem mostrar nada. */
/* ⛔ **A margem B3 dos fundos PESSOA FÍSICA não mora aqui.** Ela nasceu como um card dentro
   da seção "Posição" das abas do EMota e do ECotrim (flag `margemB3`) e a mesa a mandou para
   uma ABA PRÓPRIA em 27/10/2026 — "IMPAR / VISTA", `#tab-margem`. Aqueles fundos são pessoa
   física dos traders e não têm nada a ver com a base da JGP; um palmo abaixo do livro, o
   número convidava a somar. Nada de reintroduzir a flag: ver pos-margem.js. */
const TRADER_TABS = [
  { id: 'emota',       trader: 'EMota',      filters: ['no_hedge_cambial','no_fx_tiny'], useGroups: true  },
  { id: 'ecotrim',     trader: 'ECotrim',    filters: ['no_hedge_cambial','no_fx_tiny'], useGroups: true  },
  { id: 'portfoliorf', trader: 'PortfolioRF',filters: ['no_cash','no_fx_tiny'],            useGroups: false },
  { id: 'other',       trader: 'PAlves',     filters: ['no_hedge_cambial','no_fx_tiny'],  useGroups: false },
  // ⚰️ O `no_fx_small` (corte ABSOLUTO de 200k) foi APOSENTADO em 23/11/2026 e as abas de
  // EMota e ECotrim, as duas últimas que o tinham no padrão, passaram ao relativo — ver
  // pos-helpers.js. ⚠️ A premissa desta aba não mudou: no livro de câmbio a posição pequena
  // é o resíduo de rolagem a liquidar, e ele é para ser visto. ⭐ COM o `no_fx_tiny` desde
  // 09/10/2026 (a mesa pediu): o corte RELATIVO de 0,40 % do NAV (`FX_RESIDUO_PCT`, a régua
  // única desde 23/11/2026; eram 0,20 % até lá) tira o ruído sem esconder
  // resíduo que já é material — e, como todo chip, se desliga. ⭐ E desde 12/10/2026 ele mede
  // o dia INTEIRO (abertura, giro e saldo final), não só o que sobrou: a rolagem de EUR/USD
  // deste livro gira 10 MM e deixa 7 mil de resto, e sumia inteira do fim do dia.
  { id: 'pabinader',   trader: 'PAbinader',  filters: ['no_hedge_cambial','no_fx_tiny'], useGroups: false,
    fxFromDeals: true },
];

/* ⭐ **A aba de câmbio lembra o último trader aberto** (01/12/2026, mesa: *"quero que sempre
   fique pré-selecionado o último que eu abri; atualmente vai sempre pro PAbinader"*). Mesmo
   desenho do dropdown da Análise de Opções (`jgp_dolar_consol_trader_v1`): grava em
   `changeTabTrader` e restaura aqui, ANTES do boot — o prefetch lê `cfg.trader`, e restaurar
   depois faria a 1ª carga ser do trader errado.
   ⚠️ Valida contra a lista do dropdown: trader que saia dela (ou lixo no storage) abriria a
   aba pedindo um livro inexistente — cai no padrão. `try/catch` porque o storage pode estar
   bloqueado em `file://`; aí degrada para o padrão. */
const LS_TAB_TRADER = 'jgp_tab_trader_v1';
const TAB_TRADER_OPCOES = { pabinader: ['PAbinader', 'LAguiar'] };
function salvarTraderDaAba(tabId, trader) {
  if (!TAB_TRADER_OPCOES[tabId]) return;
  try {
    const m = JSON.parse(localStorage.getItem(LS_TAB_TRADER) || '{}');
    m[tabId] = trader;
    localStorage.setItem(LS_TAB_TRADER, JSON.stringify(m));
  } catch { /* storage indisponível: só não lembra */ }
}
(function restaurarTraderDasAbas() {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(LS_TAB_TRADER) || '{}') || {}; } catch { m = {}; }
  const aplicados = [];
  for (const [tabId, opcoes] of Object.entries(TAB_TRADER_OPCOES)) {
    const t = m[tabId], cfg = TRADER_TABS.find(x => x.id === tabId);
    if (cfg && opcoes.includes(t)) { cfg.trader = t; aplicados.push([tabId, t]); }
  }
  // Rótulo e <select> da barra têm de mostrar o mesmo trader que a aba vai carregar.
  const sync = () => aplicados.forEach(([tabId, t]) => {
    const lb = document.getElementById(`${tabId}TraderLabel`);
    const sl = document.getElementById(`${tabId}TraderSelect`);
    if (lb) lb.textContent = t;
    if (sl) sl.value = t;
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync);
  else sync();
})();

/* Abas que ganham a tira "NET por grupo de ativo" abaixo da tabela de Posição (pedido da
   mesa, set/2026). A aba `other` fica de FORA: ali o trader troca no dropdown e a tira seria
   um net de carteira que ninguém pediu — e é justamente a aba com o book mais heterogêneo
   (ação, ETF, opção de ação, perna de swap de ações), onde os rótulos por ativo objeto teriam
   de ser calibrados um a um antes de valer a pena.
   ⚠️ O corte é feito NO CONTAINER (`renderSectionsForTab`, pos-tabs.js): sem `#netsum_*` no
   DOM, o `renderTable` não pinta nada. Não filtrar dentro do `renderNetSummary` é de propósito
   — a aba de fora não paga o cálculo, e a regra fica num lugar só. */
const POS_NET_TABS = new Set(['emota', 'ecotrim', 'portfoliorf', 'pabinader']);

/* ── State ───────────────────────────────────────────────────────────────── */
let positionsData = null;       // active tab data (kept for pnl.js compat)
let detailVisible = false;
let activeTraderTab = 'emota';
const posDataByTab = {};   // tabId → positionsData
const hiddenRows   = {};              // tabId → Set<rowKey>
const swapOpeningOverrides = new Map(); // rowKey → number (override abertura SWAP)
const swapTradedOverrides  = new Map(); // rowKey → number (override trades SWAP)
const swapDv01Overrides    = new Map(); // rowKey → number (override DV01 total do SWAP → #PL segue)
const plOverrides          = new Map(); // rowKey → number (override manual #PL, fração — só posição)
const wdoUcAggregated      = new Set(); // tabIds com agregação WDO+UC ativa
/* Cache da 2ª ONDA da aba de câmbio (payload do /reference com `fx_from_deals=true`).
   ☠️ **SEPARADO do `posDataByTab` de propósito** (decisão da mesa, set/2026): a tabela de
   Posição e o PnL desta aba são iguais aos de todo trader — abertura do JRS D-1 × boletas do
   JDS — e o tratamento pelas boletas do Sophis vive SÓ nas duas tabelas de câmbio. Guardar os
   dois payloads no mesmo lugar faria a 2ª onda reescrever a tabela principal, que é
   exatamente o que não se quer. Ver pos-fxlegs.js e `loadFxDealsForTab` (pos-tabs.js). */
const fxDealsByTab = {};             // tabId → payload da 2ª onda (só as seções de câmbio)
/* Saldos de CÂMBIO por moeda — o PnL de câmbio de TODA aba de trader (21/12/2026). 2ª onda do
   `/reference` com `fx_saldos=true` (ver positions/fx_saldos.py e `fxSaldosAttach` no pnl.js): a
   Posição sai na 1ª onda e o PnL espera esta. tabId → {sig, trader, data: bloco `fx_saldos`}
   (o trader conta: a aba `pabinader` é dropdown). Em voo: `tabId|trader`. Só a aba ATIVA pede. A
   atualização automática (só Oracle) reaproveita o bloco: as pernas de ABERTURA não mudam no dia
   e a perna do dia sai da própria linha. */
const fxSaldosByTab = {};
const _fxSaldosInFlight = new Set();
const _fxSaldosFailed = new Set();
/* Cache da aba MARGEM B3 (fundos pessoa física) — `conta → payload`, mais o envelope.
   ☠️ A chave é a CONTA, não a aba: as duas contas convivem na mesma aba "IMPAR / VISTA",
   e é por conta que se grava a quantidade operada. ☠️ E fica SEPARADO do `posDataByTab`
   pelo mesmo motivo do `fxDealsByTab`, mais um: este dado não é do livro da JGP, e
   misturar os payloads seria o primeiro passo para ele vazar para um total da tela.
   `margemData === null` = ainda não carregou (o renderizador não toca no container). */
let margemData = null;        // { contas: {conta: {...}}, erro, fonte } | null
/* Abas com a tabela "Posição por moeda" QUEBRADA POR VÉNTICE (chip "⤵ Por vencimento").
   Default VAZIO — a mesa pediu o resumo (uma linha por moeda) como leitura de relance, com a
   quebra por vencimento sob demanda. Estado por aba, não global: é escolha de exibição de uma
   tela só, e sobrevive ao re-render porque o card é remontado a partir deste Set. */
const fxCcyByVertex = new Set();
/* Abas onde a "Posição por moeda" MOSTRA as moedas pequenas. Default VAZIO = escondidas
   (pedido da mesa, 09/10/2026: ocultar quem tem menos de 0,40 % de exposição, podendo
   desocultar). Estado por aba, como o `fxCcyByVertex` — é escolha de exibição de uma tela. */
const fxCcyShowSmall = new Set();

// ── FONTE ÚNICA de marreta de preço/delta, por INSTRUMENTO (instKey), não por aba/trader.
//    Mesmo ticker → mesmo valor em todas as abas. Live vem do backend (price_live/option_delta).
const priceOverrides = new Map();  // instKey → preço manual (marreta)
const deltaOverrides = new Map();  // instKey → delta manual (marreta)
const _dirtyTabs     = new Set();  // abas carregadas que precisam re-render após uma marreta

// ── Assinatura de DATA com que o cache de cada aba foi buscado (`refDate|forceOpening`).
//    Existe para o ⟳ de seção (pos-busy.js; antes o botão "⚡ Só esta aba", que ele
//    substituiu) PRESERVAR as abas já carregadas sem correr o risco de
//    servir dado de outro dia: descarta-se só a aba cuja assinatura difere dos inputs de
//    agora. Sem isto a alternativa era binária — ou apagar tudo (e a próxima aba voltava a
//    "Carregando…", que é o que a mesa reclamou) ou não apagar nada (e a tela mostrava
//    silenciosamente a data anterior ao mexer em "Data ref"/"Forçar D-1").
//    Chave = a MESMA do cache: tabId em `posDataByTab`, e `dc:<trader>` em `dolarConsolData`
//    (prefixado porque lá a chave é nome de trader, não id de aba).
const _tabFetchSig = {};
function _currentDateSig() {
  const d = document.getElementById('refDate');
  const f = document.getElementById('forceOpening');
  // ⚠️ O modo do USD/BRL entra na assinatura: ele muda a CONVERSÃO de toda linha em reais
  // (nocional em USD, #PL, DV01), então um cache buscado no outro modo é dado de outra
  // régua — reusá-lo deixaria metade da tela convertida por um dólar e metade por outro.
  return `${d ? d.value : ''}|${f ? f.value : ''}|${usdbrlLive ? 'live' : 'lock'}`;
}

/* ── USD/BRL da CONVERSÃO das exposições: TRAVADO por padrão ────────────────────────
   `false` (default) = o backend converte com o dólar interno do JRS de D-1; `true` = com o
   spot da BBG ao vivo. Vale só para as abas de TRADER (o /reference) — as abas de dólar/
   enquadramento têm régua própria.

   ☠️ **Por que travado é o default** (pedido da mesa, out/2026): com o USDBRL vivo no
   conversor, o nocional em USD e o #PL de um livro 100 % em BRL mudavam durante o pregão
   sem nenhuma boleta e sem o papel andar — e o NAV contra o qual eles são medidos já vem
   do JRS, convertido pelo dólar de D-1. Numerador vivo contra denominador de ontem.
   ⚠️ **Não trava PREÇO.** A marcação (PX_MID/PX_LAST, prêmio de opção, curva de forward de
   FX) é sempre ao vivo nos dois modos — ver `_jrs_usdbrl_locked` em positions/router.py.
   ⚠️ **Sem localStorage, de propósito:** o default é travado a cada abertura da página. A
   escolha "live" é uma conferência pontual, não um estado que deva sobreviver ao F5 e
   virar a régua silenciosa de amanhã. */
let usdbrlLive = false;

/* Põe (ou não) o `usdbrl_live` na query do /reference. Fonte única — as TRÊS chamadas do
   endpoint passam por aqui, senão uma aba converteria por um dólar e a outra por outro. */
function applyUsdbrlParam(params) {
  if (usdbrlLive) params.set('usdbrl_live', 'true');
  return params;
}
function _noteFetchSig(key) { _tabFetchSig[key] = _currentDateSig(); _tabFetchedAt[key] = Date.now(); }

/* ── IDADE de cada cache de aba, e a janela em que ele pode ser REUSADO ──────────────
   `_tabFetchedAt[chave] = Date.now()` da resposta (mesmas chaves do `_tabFetchSig`).
   Existe para a aba "Análise de Opções" poder aproveitar o payload que a aba do trader já
   trouxe — ela chama o MESMO `/reference` com os MESMOS parâmetros (conferido query string
   por query string p/ os 5 traders que têm aba) — **sem nunca mostrar preço velho**.

   ☠️ **A janela é 10s de propósito, e o número NÃO é arbitrário:** é o mesmo TTL do cache de
   resposta crua da Bloomberg no backend (`BBG_CACHE_TTL`, positions/market.py). Dentro dela,
   refazer o request devolveria os MESMOS números — o backend serviria do próprio cache. Ou
   seja, o reuso aqui **não pode** ser mais velho do que uma busca nova seria; ele economiza o
   round-trip sem criar uma classe nova de dado atrasado. Passou de 10s, busca ao vivo.
   ⚠️ Se um dia o `BBG_CACHE_TTL` do backend mudar, ESTE número muda junto — é o que sustenta
   a garantia acima. Não aumentar um sem o outro. */
const POS_REUSE_MAX_AGE_MS = 10_000;
const _tabFetchedAt = {};   // chave de cache → Date.now() da resposta que a preencheu
function _cacheAgeMs(key) {
  const t = _tabFetchedAt[key];
  return t ? Date.now() - t : Infinity;
}
function _cacheIsFresh(key) {
  return _tabFetchSig[key] === _currentDateSig() && _cacheAgeMs(key) <= POS_REUSE_MAX_AGE_MS;
}

/* Guarda de CORRIDA por aba. Com o EMota e o ECotrim carregando em PARALELO no boot (e o
   prefetch das demais logo atrás), duas cargas da mesma aba podem estar em voo — a resposta
   mais VELHA chegando por último sobrescreveria a mais nova em silêncio, que é exatamente o
   dado atrasado que não se quer. Cada disparo pega um nº; só o ÚLTIMO disparado tem
   permissão de escrever no `posDataByTab`. */
const _posLoadSeq = {};      // tabId → nº da última carga disparada
const _posInFlight = new Set();   // tabIds com carga em voo (o prefetch não duplica)

// ── Análise de Opções: seleção de linhas p/ o "⎘ Copiar" e p/ os totais ────
//    rowKey → bool. Default (1ª vez que a linha aparece): marcada se AINDA TEM POSIÇÃO
//    (final_qty ≠ 0) E NÃO for opção contra o BRL — DOL BMF, USDBRL e EURBRL (ver
//    `_isBrlOpt` em pos-render.js, fonte única do predicado; o `_isDolUsdbrlOpt` ao lado
//    dele é o do AGRUPAMENTO, mais estreito). Depois disso a escolha do usuário manda e
//    persiste entre re-renders.
const optPrintSel = new Map();

/* ── IDS DE ABA — registro único ──────────────────────────────────────────────
   ☠️ Estes `const` moraram, cada um, no módulo da sua aba (`BOLETAS_TAB_ID` no
   pos-boletas, `HEDGE_TAB_ID` no pos-hedge, e assim por diante) até 28/10/2026 — e isso
   criava uma dependência do DESPACHANTE (`pos-tabs.js`, que precisa de todos eles para
   rotear, limpar cache e comparar chave) para cada módulo de feature. No app completo
   não aparece, porque tudo carrega; no SNAPSHOT publicado, que carrega um subconjunto
   (ver `snapshot/viewer/index.html`), virava `ReferenceError` — e num script clássico
   isso **aborta o arquivo inteiro**, não só a linha.
   ⭐ Um id de aba é um rótulo, não comportamento: o lugar dele é aqui, junto do resto do
   estado, e aí o despachante funciona com qualquer subconjunto de features carregado.
   ⚠️ NÃO redeclarar nos módulos de feature — `const` duplicado no mesmo escopo global é
   `SyntaxError`, e aí o módulo inteiro não carrega. */
const DOLAR_CONSOL_TAB_ID = 'dolarconsol';   // Análise de Opções   (pos-dolar.js)
const ROLAGEM_TAB_ID      = 'rolagem';       // Hedge Cambial → Rolagem Dol (pos-rolagem.js)
const HEDGE_TAB_ID        = 'controle';      // Hedge Cambial → Controle    (pos-hedge.js)
const BOLETAS_TAB_ID      = 'boletas';       // Boletas do Dia      (pos-boletas.js)
const MARGEM_TAB_ID       = 'margem';        // Impar / Vista       (pos-margem.js)
const CALC_TAB_ID         = 'calc';          // Calculadora PL      (pos-calc.js)
const CONSOL_TAB_ID       = 'consol';        // Consolidado (grupo de traders/fundos, só qtd) (pos-consol.js)

/* ── Check Enquadramento (aba id 'dolar': dólar prev + derivativos RF) ────── */
const DOLAR_TAB_ID        = 'dolar';
const ENQ_RF_TAB_KEY      = 'enqrf';    // chave de cache do check de derivativos RF (não é aba nova)
const DOLAR_DIR_KEY       = 'dolardir'; // chave de cache da exposição direcional com look-through (mesma aba)
let   dolarOptTickers     = {};         // optKey → ticker BBG (cache do backend; cadastro de DOL)

/* ── Hidden rows helpers ─────────────────────────────────────────────────── */
