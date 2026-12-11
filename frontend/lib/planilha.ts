// Leitura de planilha no navegador (.xlsx e .csv), sem biblioteca externa.
//
// O .xlsx é um zip com arquivos XML. Aqui só se lê o valor já calculado de
// cada célula (o Excel guarda o resultado das fórmulas), sem interpretar
// fórmulas, estilos nem datas. Serve para a importação do container: códigos,
// nomes e quantidades.

export interface LinhaLida {
  /** Número da linha no arquivo (começa em 1). */
  numero: number;
  celulas: string[];
}

export interface AbaLida {
  nome: string;
  linhas: LinhaLida[];
}

const ASSINATURA_FIM_DO_ZIP = 0x06054b50;
const ASSINATURA_ENTRADA_CENTRAL = 0x02014b50;
const ASSINATURA_ENTRADA_LOCAL = 0x04034b50;

interface EntradaDoZip {
  metodo: number;
  tamanhoComprimido: number;
  inicioDoCabecalho: number;
}

function lerIndiceDoZip(bytes: Uint8Array): Map<string, EntradaDoZip> {
  const visao = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (visao.getUint32(i, true) === ASSINATURA_FIM_DO_ZIP) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw new Error("O arquivo não é uma planilha .xlsx válida.");

  const total = visao.getUint16(fim + 10, true);
  let posicao = visao.getUint32(fim + 16, true);
  const decodificador = new TextDecoder();
  const entradas = new Map<string, EntradaDoZip>();

  for (let i = 0; i < total; i++) {
    if (visao.getUint32(posicao, true) !== ASSINATURA_ENTRADA_CENTRAL) break;
    const tamanhoDoNome = visao.getUint16(posicao + 28, true);
    const tamanhoExtra = visao.getUint16(posicao + 30, true);
    const tamanhoDoComentario = visao.getUint16(posicao + 32, true);
    const nome = decodificador.decode(bytes.subarray(posicao + 46, posicao + 46 + tamanhoDoNome));
    entradas.set(nome, {
      metodo: visao.getUint16(posicao + 10, true),
      tamanhoComprimido: visao.getUint32(posicao + 20, true),
      inicioDoCabecalho: visao.getUint32(posicao + 42, true),
    });
    posicao += 46 + tamanhoDoNome + tamanhoExtra + tamanhoDoComentario;
  }
  return entradas;
}

async function lerArquivoDoZip(
  bytes: Uint8Array,
  entradas: Map<string, EntradaDoZip>,
  nome: string,
): Promise<string | null> {
  const entrada = entradas.get(nome);
  if (!entrada) return null;

  const visao = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const inicio = entrada.inicioDoCabecalho;
  if (visao.getUint32(inicio, true) !== ASSINATURA_ENTRADA_LOCAL) return null;
  const dados = inicio + 30 + visao.getUint16(inicio + 26, true) + visao.getUint16(inicio + 28, true);
  const comprimido = bytes.slice(dados, dados + entrada.tamanhoComprimido);

  if (entrada.metodo === 0) return new TextDecoder().decode(comprimido);
  if (entrada.metodo !== 8) throw new Error("A planilha usa uma compressão que não é suportada.");

  const fluxo = new Blob([comprimido]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(fluxo).text();
}

function xml(textoXml: string): Document {
  return new DOMParser().parseFromString(textoXml, "application/xml");
}

function elementos(raiz: Document | Element, nome: string): Element[] {
  return [...raiz.getElementsByTagNameNS("*", nome)];
}

function textoDosT(elemento: Element): string {
  return elementos(elemento, "t")
    .map((t) => t.textContent ?? "")
    .join("");
}

/** "AB12" → 27 (índice da coluna, começando em 0). */
function indiceDaColuna(referencia: string): number {
  const letras = referencia.replace(/[^A-Z]/gi, "").toUpperCase();
  let indice = 0;
  for (const letra of letras) indice = indice * 26 + (letra.charCodeAt(0) - 64);
  return indice - 1;
}

function lerAbaXlsx(documento: Document, textos: string[]): LinhaLida[] {
  return elementos(documento, "row").map((linha, posicao) => {
    const numero = Number(linha.getAttribute("r")) || posicao + 1;
    const celulas: string[] = [];
    for (const celula of elementos(linha, "c")) {
      const referencia = celula.getAttribute("r");
      const coluna = referencia ? indiceDaColuna(referencia) : celulas.length;
      const tipo = celula.getAttribute("t");
      const valor = elementos(celula, "v")[0]?.textContent ?? "";
      const texto =
        tipo === "s"
          ? (textos[Number(valor)] ?? "")
          : tipo === "inlineStr"
            ? textoDosT(celula)
            : valor;
      while (celulas.length < coluna) celulas.push("");
      celulas[coluna] = texto;
    }
    return { numero, celulas };
  });
}

function caminhoNoZip(alvo: string): string {
  return alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, "")}`;
}

async function lerXlsx(arquivo: File): Promise<AbaLida[]> {
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const entradas = lerIndiceDoZip(bytes);

  const [livro, relacoes, compartilhados] = await Promise.all([
    lerArquivoDoZip(bytes, entradas, "xl/workbook.xml"),
    lerArquivoDoZip(bytes, entradas, "xl/_rels/workbook.xml.rels"),
    lerArquivoDoZip(bytes, entradas, "xl/sharedStrings.xml"),
  ]);
  if (!livro || !relacoes) throw new Error("O arquivo não é uma planilha .xlsx válida.");

  const textos = compartilhados ? elementos(xml(compartilhados), "si").map(textoDosT) : [];
  const alvos = new Map(
    elementos(xml(relacoes), "Relationship").map((r) => [
      r.getAttribute("Id") ?? "",
      r.getAttribute("Target") ?? "",
    ]),
  );

  const abas: AbaLida[] = [];
  for (const aba of elementos(xml(livro), "sheet")) {
    const id =
      aba.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ) ?? aba.getAttribute("r:id");
    const alvo = id ? alvos.get(id) : undefined;
    if (!alvo) continue;
    const conteudo = await lerArquivoDoZip(bytes, entradas, caminhoNoZip(alvo));
    if (!conteudo) continue;
    abas.push({ nome: aba.getAttribute("name") ?? `Aba ${abas.length + 1}`, linhas: lerAbaXlsx(xml(conteudo), textos) });
  }
  return abas;
}

function decodificarTexto(bytes: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  // CSV salvo pelo Excel em português costuma vir em Windows-1252.
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

function separadorDoCsv(primeiraLinha: string): string {
  const candidatos = [";", ",", "\t"];
  return candidatos.reduce((melhor, atual) =>
    primeiraLinha.split(atual).length > primeiraLinha.split(melhor).length ? atual : melhor,
  );
}

function lerCsvTexto(texto: string): LinhaLida[] {
  const semBom = texto.replace(/^﻿/, "");
  const separador = separadorDoCsv(semBom.split(/\r?\n/, 1)[0] ?? "");
  const linhas: LinhaLida[] = [];
  let celulas: string[] = [];
  let atual = "";
  let entreAspas = false;
  let numero = 1;

  const fecharLinha = () => {
    celulas.push(atual);
    linhas.push({ numero, celulas });
    celulas = [];
    atual = "";
    numero += 1;
  };

  for (let i = 0; i < semBom.length; i++) {
    const letra = semBom[i];
    if (entreAspas) {
      if (letra === '"' && semBom[i + 1] === '"') {
        atual += '"';
        i++;
      } else if (letra === '"') {
        entreAspas = false;
      } else {
        atual += letra;
      }
    } else if (letra === '"') {
      entreAspas = true;
    } else if (letra === separador) {
      celulas.push(atual);
      atual = "";
    } else if (letra === "\n") {
      fecharLinha();
    } else if (letra !== "\r") {
      atual += letra;
    }
  }
  if (atual || celulas.length > 0) fecharLinha();
  return linhas;
}

/** Lê um .xlsx (todas as abas) ou um .csv (uma aba só). */
export async function lerPlanilha(arquivo: File): Promise<AbaLida[]> {
  const nome = arquivo.name.toLowerCase();
  if (nome.endsWith(".xlsx")) return lerXlsx(arquivo);
  if (nome.endsWith(".csv") || nome.endsWith(".txt")) {
    return [{ nome: arquivo.name, linhas: lerCsvTexto(decodificarTexto(await arquivo.arrayBuffer())) }];
  }
  throw new Error("Envie um arquivo .xlsx ou .csv. Arquivos .xls antigos precisam ser salvos como .xlsx.");
}

/**
 * Número escrito na planilha: "50", "1900", "1.900" (milhar) ou "50,0".
 * Nulo quando a célula está vazia ou não é número.
 */
export function lerNumero(bruto: string): number | null {
  const limpo = bruto.trim().replace(/\s/g, "");
  if (!limpo) return null;
  const normalizado = limpo.includes(",")
    ? limpo.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(limpo)
      ? limpo.replace(/\./g, "")
      : limpo;
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? numero : null;
}
