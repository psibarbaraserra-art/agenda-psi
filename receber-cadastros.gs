/**
 * Caixa de entrada dos cadastros da Agenda Psi (Barbara Serra) - versao 4 (cadastros + sincronizacao entre aparelhos).
 *
 * 1) Troque SENHA (so na linha abaixo) por uma senha so sua, com letras e numeros.
 * 2) Salve (disquete). No menu de funcoes (ao lado de Executar) escolha "autorizar", clique em Executar
 *    e permita o acesso. Isso cria/encontra a planilha onde os cadastros ficam.
 * 3) Implantar > Gerenciar implantacoes > lapis > Versao: Nova versao > Implantar.
 * 4) Teste: abra o endereco /exec no navegador com ?ping=1 no final.
 */
const SENHA = 'TROQUE-AQUI';
const PADRAO = ['TROQUE', 'AQUI'].join('-');

function planilha_() {
  const props = PropertiesService.getScriptProperties();
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    const id = props.getProperty('PLANILHA_ID');
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
    if (!ss) { ss = SpreadsheetApp.create('Cadastros Agenda Psi'); props.setProperty('PLANILHA_ID', ss.getId()); }
  }
  return ss;
}
function aba_() {
  const ss = planilha_();
  let sh = ss.getSheetByName('Cadastros');
  if (!sh) { sh = ss.insertSheet('Cadastros'); sh.appendRow(['id', 'recebido em', 'cadastro', 'importado']); }
  return sh;
}
function dados_() {
  const ss = planilha_();
  let sh = ss.getSheetByName('Dados');
  if (!sh) {
    sh = ss.insertSheet('Dados');
    sh.appendRow(['colecao', 'id', 'atualizado', 'apagado', 'json', 'servidor']);
    sh.getRange('A:F').setNumberFormat('@');
  }
  return sh;
}
const COLECOES = ['agenda', 'pacientes', 'evolucoes', 'tarefas', 'config'];

// Sincronizacao: recebe o que mudou num aparelho e devolve o que mudou nos outros.
function sync_(o) {
  const sh = dados_();
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ult = sh.getLastRow();
    const rows = ult > 1 ? sh.getRange(2, 1, ult - 1, 6).getValues() : [];
    const idx = {};
    let maxSrv = 0;
    rows.forEach(function (r, k) { idx[r[0] + '|' + r[1]] = k; if (+r[5] > maxSrv) maxSrv = +r[5]; });
    const srv = Math.max(Date.now(), maxSrv + 1);
    const since = +o.since || 0;
    const aceitos = {}, devolver = {}, rejeitados = [];
    let mudou = false;
    (Array.isArray(o.changes) ? o.changes : []).forEach(function (ch) {
      if (!ch || COLECOES.indexOf(ch.c) < 0 || typeof ch.i !== 'string' || !ch.i || ch.i.length > 80) return;
      let j = ch.d ? '' : String(ch.j || '');
      if (j.length > 45000) { rejeitados.push(ch.i); return; }
      const key = ch.c + '|' + ch.i, k = idx[key], u = +ch.u || 0;
      if (k !== undefined) {
        if (+rows[k][2] > u) { devolver[key] = true; return; }
        if (ch.d) j = String(rows[k][4] || '');  // apagar nao destroi o conteudo (fica recuperavel)
        rows[k] = [ch.c, ch.i, u, ch.d ? 1 : 0, j, srv];
      } else {
        rows.push([ch.c, ch.i, u, ch.d ? 1 : 0, j, srv]);
        idx[key] = rows.length - 1;
      }
      aceitos[key] = true; mudou = true;
    });
    if (mudou) sh.getRange(2, 1, rows.length, 6).setValues(rows);
    const items = [];
    rows.forEach(function (r) {
      const key = r[0] + '|' + r[1];
      if ((!aceitos[key] && +r[5] > since) || devolver[key]) items.push({ c: String(r[0]), i: String(r[1]), u: +r[2], d: +r[3] ? 1 : 0, j: String(r[4] || '') });
    });
    return { ok: true, cursor: Math.max(since, mudou ? srv : maxSrv), items: items, rejeitados: rejeitados };
  } finally {
    lock.releaseLock();
  }
}

function resp_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function autorizar() {
  Logger.log('Planilha dos cadastros: ' + planilha_().getUrl());
}

// O paciente envia a ficha: grava uma linha.
function doPost(e) {
  try {
    const o = JSON.parse(e.postData.contents);
    if (o && o.action === 'sync') {
      if (SENHA === PADRAO || String(o.token || '').trim() !== SENHA.trim()) return resp_({ ok: false, erro: 'token' });
      return resp_(sync_(o));
    }
    if (!o || typeof o.code !== 'string' || o.code.length > 8000 || o.code.indexOf('BS1:') !== 0) return resp_({ ok: false, erro: 'dados' });
    const lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try { aba_().appendRow([Utilities.getUuid(), new Date().toISOString(), o.code, '']); } finally { lock.releaseLock(); }
    return resp_({ ok: true });
  } catch (err) {
    return resp_({ ok: false, erro: 'falha', detalhe: String(err) });
  }
}

// O aplicativo busca os cadastros novos. A senha e verificada aqui, sem precisar mexer em mais nada.
function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    if (p.ping) {
      const sh = aba_();
      return resp_({ ok: true, versao: 8, senhaConfigurada: SENHA !== PADRAO, planilha: planilha_().getUrl(), linhas: Math.max(0, sh.getLastRow() - 1) });
    }
    if (SENHA === PADRAO || String(p.token || '').trim() !== SENHA.trim()) return resp_({ ok: false, erro: 'token' });
    const sh = aba_();
    const dados = sh.getDataRange().getValues();
    if (p.action === 'done') {
      const ids = String(p.ids || '').split(',');
      for (let i = 1; i < dados.length; i++) if (ids.indexOf(String(dados[i][0])) > -1) sh.getRange(i + 1, 4).setValue('sim');
      return resp_({ ok: true });
    }
    const itens = [];
    for (let i = 1; i < dados.length; i++) {
      if (dados[i][3] !== 'sim') itens.push({ id: String(dados[i][0]), ts: String(dados[i][1]), code: String(dados[i][2]) });
    }
    return resp_({ ok: true, itens: itens });
  } catch (err) {
    return resp_({ ok: false, erro: 'falha', detalhe: String(err) });
  }
}
