import { Repositorio, limparCache } from './github.js';
import { abrirPdf, montarPdf } from './pdf.js';

const $ = (id) => document.getElementById(id);
const PASTA_PDF = 'musicas/';
const PASTA_REP = 'repertorios/';
const LIMITE_MB = 35;
const REPO_VALIDO = /^[\w.-]+\/[\w.-]+$/;
const CHAVE_CFG = 'repertorio:config';
const CHAVE_RASCUNHO = 'repertorio:rascunho';

let repo = null;
let musicas = new Map(); // caminho -> { sha, titulo }
let salvos = new Map(); // caminho -> { sha, nome, musicas }
let atual = { nome: '', musicas: [], arquivo: '' };
let ocupado = false;

/* ---------- utilidades ---------- */

const semAcento = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tituloDe = (caminho) => caminho.split('/').pop().replace(/\.pdf$/i, '');
const nomeSeguro = (t) => t.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').trim();

function ler(chave) {
  try { return JSON.parse(localStorage.getItem(chave)); } catch { return null; }
}

function avisar(texto, erro = false) {
  $('aviso').textContent = texto;
  $('aviso').hidden = !texto;
  $('aviso').classList.toggle('erro', erro);
}

function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos);
  return e;
}

function botao(texto, rotulo, acao, disabled = false) {
  const b = el('button', { type: 'button', textContent: texto, title: rotulo, onclick: acao, disabled });
  b.setAttribute('aria-label', rotulo);
  return b;
}

/** Roda uma operação por vez e mostra o erro, se houver. */
async function executar(acao) {
  if (ocupado) return;
  ocupado = true;
  desenhar();
  try {
    await acao();
  } catch (e) {
    console.error(e);
    avisar(e.message, true);
  } finally {
    ocupado = false;
    desenhar();
  }
}

/* ---------- telas ---------- */

function desenhar() {
  const conectado = Boolean(repo);
  $('tela-config').hidden = conectado;
  $('tela-app').hidden = !conectado;
  $('conta').hidden = !conectado;
  document.querySelectorAll('button').forEach((b) => { b.disabled = ocupado; });
  if (!conectado) return;

  localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(atual));
  desenharBiblioteca();
  desenharRepertorio();
}

function desenharBiblioteca() {
  const filtro = semAcento($('busca').value.trim());
  const visiveis = [...musicas]
    .filter(([, m]) => semAcento(m.titulo).includes(filtro))
    .sort(([, a], [, b]) => a.titulo.localeCompare(b.titulo, 'pt-BR', { numeric: true }));
  $('total').textContent = musicas.size ? `(${musicas.size})` : '';
  $('lista-musicas').replaceChildren(...visiveis.map(([caminho, m]) => {
    const dentro = atual.musicas.includes(caminho);
    return el('li', { className: 'item' },
      el('span', { className: 'titulo', textContent: m.titulo }),
      botao('Ver', `Ver ${m.titulo}`, () => ver(caminho), ocupado),
      botao('Apagar', `Apagar ${m.titulo}`, () => apagar(caminho), ocupado),
      botao(dentro ? '✓' : '+', dentro ? `Tirar ${m.titulo} do repertório` : `Adicionar ${m.titulo} ao repertório`,
        () => alternar(caminho), ocupado));
  }));
  $('vazio-musicas').hidden = visiveis.length > 0;
  $('vazio-musicas').textContent = musicas.size
    ? 'Nenhuma música com esse nome.'
    : 'Nenhuma música ainda. Clique em Enviar PDFs ou arraste os arquivos para cá.';
}

function desenharRepertorio() {
  const n = atual.musicas.length;
  $('total-sel').textContent = n ? `(${n})` : '';
  if ($('nome').value !== atual.nome) $('nome').value = atual.nome;
  $('lista-sel').replaceChildren(...atual.musicas.map((caminho, i) => {
    const existe = musicas.has(caminho);
    const titulo = tituloDe(caminho);
    const li = el('li', { className: 'item', draggable: !ocupado },
      el('span', { className: 'num', textContent: `${i + 1}.` }),
      el('span', { className: `titulo${existe ? '' : ' sumiu'}`, textContent: existe ? titulo : `${titulo} (apagada)` }),
      botao('↑', `Subir ${titulo}`, () => mover(i, i - 1), ocupado || i === 0),
      botao('↓', `Descer ${titulo}`, () => mover(i, i + 1), ocupado || i === n - 1),
      botao('×', `Tirar ${titulo} do repertório`, () => alternar(caminho), ocupado));
    li.ondragstart = (e) => {
      e.dataTransfer.setData('text/x-posicao', String(i));
      e.dataTransfer.effectAllowed = 'move';
      li.classList.add('arrastando');
    };
    li.ondragend = () => li.classList.remove('arrastando');
    li.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-posicao')) e.preventDefault(); };
    li.ondrop = (e) => {
      const de = e.dataTransfer.getData('text/x-posicao');
      if (de === '') return;
      e.preventDefault();
      mover(Number(de), i);
    };
    return li;
  }));
  $('vazio-sel').hidden = n > 0;

  const opcoes = [...salvos].sort(([, a], [, b]) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
  $('salvos').replaceChildren(
    el('option', { value: '', textContent: salvos.size ? 'Abrir repertório salvo' : 'Nenhum repertório salvo' }),
    ...opcoes.map(([caminho, r]) => el('option', { value: caminho, textContent: r.nome })));
  $('salvos').value = salvos.has(atual.arquivo) ? atual.arquivo : '';
  $('salvos').disabled = ocupado;
  $('excluir-rep').disabled = ocupado || !salvos.has(atual.arquivo);
  $('gerar').disabled = $('salvar').disabled = ocupado || n === 0;
  desenharEstado();
}

function desenharEstado() {
  const salvo = salvos.has(atual.arquivo);
  let texto = '';
  if (temMudancas()) texto = salvo ? 'Mudanças ainda não salvas.' : 'Repertório ainda não salvo.';
  else if (salvo) texto = 'Salvo com a ordem das músicas. Abre em qualquer aparelho conectado.';
  $('estado').textContent = texto;
}

/* ---------- conexão ---------- */

async function carregar() {
  avisar('Carregando músicas...');
  const arquivos = await repo.listar();
  musicas = new Map(arquivos
    .filter((a) => a.path.startsWith(PASTA_PDF) && /\.pdf$/i.test(a.path))
    .map((a) => [a.path, { sha: a.sha, titulo: tituloDe(a.path) }]));
  const lidos = await Promise.all(arquivos
    .filter((a) => a.path.startsWith(PASTA_REP) && a.path.endsWith('.json'))
    .map(async (a) => {
      const texto = new TextDecoder().decode(await repo.baixar(a.sha));
      try {
        const r = JSON.parse(texto);
        if (typeof r.nome !== 'string' || !Array.isArray(r.musicas)) return null;
        return [a.path, { sha: a.sha, nome: r.nome, musicas: r.musicas.filter((m) => typeof m === 'string') }];
      } catch { return null; } // arquivo editado à mão e quebrado: ignora
    }));
  salvos = new Map(lidos.filter(Boolean));
  avisar('');
}

async function conectar({ nome, token }) {
  avisar('Conectando...');
  const novo = new Repositorio(nome, token);
  const { privado } = await novo.conectar();
  localStorage.setItem(CHAVE_CFG, JSON.stringify({ nome, token }));
  repo = novo;
  $('repo-nome').textContent = nome;
  const rascunho = ler(CHAVE_RASCUNHO);
  if (Array.isArray(rascunho?.musicas)) atual = { ...atual, ...rascunho };
  await carregar();
  if (!privado) avisar('Atenção: este repositório é público, então qualquer pessoa pode ver os PDFs. Para esconder, mude para privado nas configurações dele no GitHub.', true);
}

/* ---------- outros aparelhos ---------- */

// Os dados vão depois do #, parte do endereço que o navegador não envia ao servidor.
function linkDeConexao() {
  const { nome, token } = ler(CHAVE_CFG);
  return `${location.origin}${location.pathname}#${new URLSearchParams({ repo: nome, token })}`;
}

function mostrarAparelho() {
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(linkDeConexao());
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  $('copiar-link').textContent = 'Copiar link';
  $('dlg-aparelho').showModal();
}

/** Lê os dados do link de conexão e tira o token do endereço e do histórico. */
function lerLink() {
  const dados = new URLSearchParams(location.hash.slice(1));
  const nome = dados.get('repo');
  const token = dados.get('token');
  if (!token) return null;
  history.replaceState(null, '', location.pathname);
  return REPO_VALIDO.test(nome ?? '') ? { nome, token } : null;
}

function iniciar() {
  const salva = ler(CHAVE_CFG);
  const link = lerLink();
  const aceito = link && confirm(`Conectar este aparelho ao repositório ${link.nome}?`);
  const cfg = aceito ? link : salva;
  if (cfg?.nome && cfg?.token) {
    $('cfg-repo').value = cfg.nome;
    executar(() => conectar(cfg));
  } else {
    desenhar();
  }
}

/* ---------- músicas ---------- */

async function enviar(lista) {
  const falhas = [];
  let enviados = 0;
  // Um por vez: cada envio é um commit, e commits simultâneos entram em conflito.
  for (const [i, arquivo] of lista.entries()) {
    const titulo = nomeSeguro(arquivo.name.replace(/\.pdf$/i, '')) || 'Sem nome';
    avisar(`Enviando ${i + 1} de ${lista.length}: ${titulo}`);
    try {
      if (arquivo.size > LIMITE_MB * 1024 * 1024) throw new Error(`"${titulo}" passa de ${LIMITE_MB} MB.`);
      await abrirPdf(await arquivo.arrayBuffer(), titulo);
      const novo = `${PASTA_PDF}${titulo}.pdf`;
      const caminho = [...musicas.keys()].find((c) => c.toLowerCase() === novo.toLowerCase()) ?? novo;
      const existente = musicas.get(caminho);
      if (existente && !confirm(`"${titulo}" já existe. Substituir?`)) continue;
      const sha = await repo.gravar(caminho, arquivo, existente?.sha);
      musicas.set(caminho, { sha, titulo: tituloDe(caminho) });
      enviados++;
      desenharBiblioteca();
    } catch (e) {
      falhas.push(e.status === undefined ? e.message : `"${titulo}": ${e.message}`);
      if (e.status === 401 || e.status === 0) break;
    }
  }
  const resumo = `${enviados} de ${lista.length} ${lista.length === 1 ? 'PDF enviado' : 'PDFs enviados'}.`;
  avisar([resumo, ...falhas].join('\n'), falhas.length > 0);
}

function ver(caminho) {
  // A aba precisa abrir já no clique, senão o navegador bloqueia.
  const aba = window.open('', '_blank');
  executar(async () => {
    try {
      const dados = await repo.baixar(musicas.get(caminho).sha);
      const url = URL.createObjectURL(new Blob([dados], { type: 'application/pdf' }));
      if (aba) aba.location = url;
      else avisar('O navegador bloqueou a nova aba. Libere pop-ups para este site.', true);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      aba?.close();
      throw e;
    }
  });
}

function apagar(caminho) {
  const { sha, titulo } = musicas.get(caminho);
  const usos = [...salvos.values()].filter((r) => r.musicas.includes(caminho)).map((r) => r.nome);
  const extra = usos.length ? `\n\nEla está nestes repertórios: ${usos.join(', ')}.` : '';
  if (!confirm(`Apagar "${titulo}" da biblioteca?${extra}`)) return;
  executar(async () => {
    await repo.excluir(caminho, sha);
    musicas.delete(caminho);
    atual.musicas = atual.musicas.filter((c) => c !== caminho);
    avisar(`"${titulo}" apagada.`);
  });
}

/* ---------- repertório ---------- */

function alternar(caminho) {
  atual.musicas = atual.musicas.includes(caminho)
    ? atual.musicas.filter((c) => c !== caminho)
    : [...atual.musicas, caminho];
  desenhar();
}

function mover(de, para) {
  const [item] = atual.musicas.splice(de, 1);
  atual.musicas.splice(para, 0, item);
  desenhar();
}

function temMudancas() {
  const salvo = salvos.get(atual.arquivo);
  if (!salvo) return atual.musicas.length > 0;
  return salvo.nome !== atual.nome || JSON.stringify(salvo.musicas) !== JSON.stringify(atual.musicas);
}

function trocar(arquivo) {
  if (!temMudancas() || confirm('Descartar as mudanças não salvas deste repertório?')) {
    const r = salvos.get(arquivo);
    atual = r ? { nome: r.nome, musicas: [...r.musicas], arquivo } : { nome: '', musicas: [], arquivo: '' };
    avisar('');
  }
  desenhar();
}

async function salvar() {
  const nome = atual.nome.trim();
  if (!nome) {
    $('nome').focus();
    throw new Error('Dê um nome ao repertório antes de salvar.');
  }
  const base = semAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'repertorio';
  const arquivo = `${PASTA_REP}${base}.json`;
  const existente = salvos.get(arquivo);
  if (existente && arquivo !== atual.arquivo && !confirm(`Já existe o repertório "${existente.nome}". Substituir?`)) return;
  avisar('Salvando...');
  const dados = { nome, musicas: [...atual.musicas] };
  const sha = await repo.gravar(arquivo, new Blob([JSON.stringify(dados, null, 2)]), existente?.sha);
  salvos.set(arquivo, { sha, ...dados });
  atual = { nome, musicas: [...dados.musicas], arquivo };
  avisar(`Repertório "${nome}" salvo.`);
}

async function gerar() {
  const sumidas = atual.musicas.filter((c) => !musicas.has(c));
  if (sumidas.length) throw new Error(`Tire do repertório as músicas apagadas: ${sumidas.map(tituloDe).join(', ')}.`);
  const partes = [];
  for (const [i, caminho] of atual.musicas.entries()) {
    const { sha, titulo } = musicas.get(caminho);
    avisar(`Baixando ${i + 1} de ${atual.musicas.length}: ${titulo}`);
    partes.push({ titulo, dados: await repo.baixar(sha) });
  }
  avisar('Montando o PDF...');
  const nome = atual.nome.trim() || 'Repertório';
  const bytes = await montarPdf(nome, partes, $('indice').checked);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = el('a', { href: url, download: `${nomeSeguro(nome)}.pdf` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  avisar('PDF gerado. Veja nos downloads.');
}

/* ---------- eventos ---------- */

$('form-config').onsubmit = (e) => {
  e.preventDefault();
  const nome = $('cfg-repo').value.trim()
    .replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '').replace(/\.git$/, '');
  if (!REPO_VALIDO.test(nome)) return avisar('Use o formato usuario/repositorio.', true);
  const token = $('cfg-token').value.trim();
  executar(async () => {
    await conectar({ nome, token });
    $('cfg-token').value = '';
  });
};

$('sair').onclick = async () => {
  if (temMudancas() && !confirm('O repertório aberto tem mudanças não salvas. Sair mesmo assim?')) return;
  localStorage.removeItem(CHAVE_CFG);
  localStorage.removeItem(CHAVE_RASCUNHO);
  await limparCache();
  location.reload();
};

$('aparelho').onclick = mostrarAparelho;
$('fechar-aparelho').onclick = () => $('dlg-aparelho').close();
$('dlg-aparelho').onclose = () => $('qr').replaceChildren();
$('copiar-link').onclick = async () => {
  try {
    await navigator.clipboard.writeText(linkDeConexao());
    $('copiar-link').textContent = 'Copiado';
  } catch {
    $('copiar-link').textContent = 'Não deu para copiar';
  }
};
// Link aberto em uma aba que já estava no site.
window.addEventListener('hashchange', () => { if (!ocupado) iniciar(); });

$('recarregar').onclick = () => executar(carregar);
$('busca').oninput = desenharBiblioteca;
$('nome').oninput = () => {
  atual.nome = $('nome').value;
  localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(atual));
  desenharEstado();
};
$('novo').onclick = () => trocar('');
$('salvos').onchange = () => trocar($('salvos').value);
$('salvar').onclick = () => executar(salvar);
$('gerar').onclick = () => executar(gerar);
$('excluir-rep').onclick = () => {
  const { arquivo } = atual;
  const { nome, sha } = salvos.get(arquivo);
  if (!confirm(`Excluir o repertório "${nome}"? As músicas continuam na biblioteca.`)) return;
  executar(async () => {
    await repo.excluir(arquivo, sha);
    salvos.delete(arquivo);
    atual = { nome: '', musicas: [], arquivo: '' };
    avisar(`Repertório "${nome}" excluído.`);
  });
};

$('enviar').onclick = () => $('arquivos').click();
$('arquivos').onchange = () => {
  const lista = [...$('arquivos').files];
  $('arquivos').value = '';
  if (lista.length) executar(() => enviar(lista));
};

// Soltar um arquivo fora da área não deve tirar a pessoa da página.
const temArquivos = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (!temArquivos(e)) return;
  e.preventDefault();
  $('biblioteca').classList.toggle('soltar', Boolean(repo));
});
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('biblioteca').classList.remove('soltar'); });
window.addEventListener('drop', (e) => {
  if (!temArquivos(e)) return;
  e.preventDefault();
  $('biblioteca').classList.remove('soltar');
  const lista = [...e.dataTransfer.files];
  if (repo && lista.length) executar(() => enviar(lista));
});

iniciar();
