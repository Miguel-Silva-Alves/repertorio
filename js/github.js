// Acesso ao repositório de PDFs pela API REST do GitHub.
const API = 'https://api.github.com';
const CACHE = 'repertorio-pdfs';

export class ErroGitHub extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

const MENSAGENS = {
  401: 'Token inválido ou expirado. Clique em Sair e conecte com um token novo.',
  403: 'O GitHub recusou o acesso. Confira se o token tem a permissão "Contents: Read and write" ou se o limite de uso foi atingido.',
  404: 'Repositório ou arquivo não encontrado. Confira o nome e se o token tem acesso a ele.',
  409: 'O repositório mudou em outro lugar. Clique em Atualizar e tente de novo.',
  422: 'O GitHub não aceitou o arquivo. Clique em Atualizar e tente de novo.',
};

const codificar = (caminho) => caminho.split('/').map(encodeURIComponent).join('/');

function paraBase64(blob) {
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(leitor.result.slice(leitor.result.indexOf(',') + 1));
    leitor.onerror = () => falha(leitor.error);
    leitor.readAsDataURL(blob);
  });
}

export const limparCache = async () => { if (globalThis.caches) await caches.delete(CACHE); };

export class Repositorio {
  constructor(nome, token) {
    this.base = `${API}/repos/${codificar(nome)}`;
    this.token = token;
  }

  async pedir(caminho, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
    let r;
    try {
      r = await fetch(this.base + caminho, {
        method,
        cache: 'no-store',
        headers: {
          Accept: accept,
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new ErroGitHub(0, 'Sem conexão com o GitHub. Confira a internet.');
    }
    if (!r.ok) throw new ErroGitHub(r.status, MENSAGENS[r.status] ?? `Erro ${r.status} do GitHub.`);
    return r;
  }

  async conectar() {
    const info = await (await this.pedir('')).json();
    this.branch = info.default_branch;
    return { privado: info.private };
  }

  /** Todos os arquivos do repositório: [{ path, sha, size }]. */
  async listar() {
    try {
      const r = await this.pedir(`/git/trees/${encodeURIComponent(this.branch)}?recursive=1`);
      return (await r.json()).tree.filter((a) => a.type === 'blob');
    } catch (e) {
      if (e.status === 409) return []; // repositório ainda sem nenhum commit
      throw e;
    }
  }

  /** Conteúdo pelo sha. Um sha nunca muda de conteúdo, então pode ficar em cache. */
  async baixar(sha) {
    const chave = `https://cache.invalid/${sha}`;
    let cache = null;
    try {
      cache = await caches.open(CACHE);
      const salvo = await cache.match(chave);
      if (salvo) return await salvo.arrayBuffer();
    } catch { /* cache indisponível: baixa direto */ }
    const r = await this.pedir(`/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' });
    const dados = await r.arrayBuffer();
    try { await cache?.put(chave, new Response(dados.slice(0))); } catch { /* sem espaço */ }
    return dados;
  }

  /** Cria o arquivo ou, se receber o sha atual, substitui. Devolve o sha novo. */
  async gravar(caminho, blob, sha) {
    const r = await this.pedir(`/contents/${codificar(caminho)}`, {
      method: 'PUT',
      body: { message: `${sha ? 'Atualiza' : 'Adiciona'} ${caminho}`, content: await paraBase64(blob), sha },
    });
    return (await r.json()).content.sha;
  }

  async excluir(caminho, sha) {
    await this.pedir(`/contents/${codificar(caminho)}`, {
      method: 'DELETE',
      body: { message: `Remove ${caminho}`, sha },
    });
  }
}
