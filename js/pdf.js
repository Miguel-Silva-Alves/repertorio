// Junta os PDFs no navegador. PDFLib vem de vendor/pdf-lib.min.js.
const { PDFDocument, PDFName, StandardFonts, rgb } = globalThis.PDFLib;

const A4 = [595.28, 841.89];
const MARGEM = 56;
const LINHA = 24;
const TOPO = A4[1] - 130;
const POR_PAGINA = Math.floor((TOPO - MARGEM) / LINHA) + 1;

export async function abrirPdf(dados, nome) {
  try {
    const doc = await PDFDocument.load(dados);
    doc.getPageCount();
    return doc;
  } catch (e) {
    throw new Error(/encrypted/i.test(e.message)
      ? `"${nome}" está protegido com senha. Remova a proteção e envie de novo.`
      : `"${nome}" não é um PDF válido.`);
  }
}

// A fonte padrão do PDF cobre acentos do português, mas não emojis e outros alfabetos.
function limpar(texto, fonte) {
  return [...texto].map((c) => {
    try { fonte.encodeText(c); return c; } catch { return '?'; }
  }).join('');
}

function caber(texto, fonte, tamanho, largura) {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= largura) return texto;
  while (texto && fonte.widthOfTextAtSize(`${texto}...`, tamanho) > largura) texto = texto.slice(0, -1);
  return `${texto}...`;
}

/** musicas: [{ titulo, dados }]. Devolve os bytes do PDF final. */
export async function montarPdf(nome, musicas, comIndice) {
  const saida = await PDFDocument.create();
  saida.setTitle(nome);
  const nIndice = comIndice ? Math.ceil(musicas.length / POR_PAGINA) : 0;
  const paginasIndice = Array.from({ length: nIndice }, () => saida.addPage(A4));

  const entradas = [];
  for (const { titulo, dados } of musicas) {
    const origem = await abrirPdf(dados, titulo);
    const paginas = await saida.copyPages(origem, origem.getPageIndices());
    entradas.push({ titulo, numero: saida.getPageCount() + 1, alvo: paginas[0] });
    paginas.forEach((p) => saida.addPage(p));
  }

  if (comIndice) {
    const normal = await saida.embedFont(StandardFonts.Helvetica);
    const negrito = await saida.embedFont(StandardFonts.HelveticaBold);
    const direita = A4[0] - MARGEM;
    paginasIndice.forEach((pagina, p) => {
      pagina.drawText(caber(limpar(nome, negrito), negrito, 22, direita - MARGEM),
        { x: MARGEM, y: A4[1] - 80, size: 22, font: negrito });
      const links = [];
      entradas.slice(p * POR_PAGINA, (p + 1) * POR_PAGINA).forEach((e, i) => {
        const y = TOPO - i * LINHA;
        const num = String(e.numero);
        const texto = `${p * POR_PAGINA + i + 1}. ${limpar(e.titulo, normal)}`;
        pagina.drawText(caber(texto, normal, 12, direita - MARGEM - 40), { x: MARGEM, y, size: 12, font: normal });
        pagina.drawText(num, { x: direita - normal.widthOfTextAtSize(num, 12), y, size: 12, font: normal });
        pagina.drawLine({
          start: { x: MARGEM, y: y - 7 }, end: { x: direita, y: y - 7 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8),
        });
        // Clicar na linha do índice leva à música.
        links.push(saida.context.register(saida.context.obj({
          Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0],
          Rect: [MARGEM, y - 7, direita, y + 15],
          Dest: [e.alvo.ref, 'Fit'],
        })));
      });
      pagina.node.set(PDFName.of('Annots'), saida.context.obj(links));
    });
  }
  return saida.save();
}
