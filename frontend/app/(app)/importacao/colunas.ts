// Acha, em uma aba da planilha do container, a linha de cabeçalho e as colunas
// de código, produto e quantidade. É só uma sugestão: a pessoa pode trocar as
// colunas na tela antes de conferir.

import type { LinhaDaPlanilha } from "@estoque/backend/tipos";
import { lerNumero, type AbaLida, type LinhaLida } from "@/lib/planilha";

export interface ColunasDaAba {
  /** Índice da linha de cabeçalho no array da aba (-1 quando não há cabeçalho). */
  cabecalho: number;
  codigo: number;
  nome: number;
  quantidade: number;
}

const LINHAS_PARA_PROCURAR_CABECALHO = 10;
const PARECE_CODIGO = /^\d{4,}(\.0+)?$/;

const normalizar = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toUpperCase();

const eCabecalhoDeQuantidade = (texto: string) => /^(QTDE?|QUANT)/.test(normalizar(texto));
const eCabecalhoDeNome = (texto: string) => /^(PRODUTO|DESCRI)/.test(normalizar(texto));
const eCabecalhoDeCodigo = (texto: string) => /^(COD|REF)/.test(normalizar(texto));

function acharCabecalho(aba: AbaLida): number {
  return aba.linhas
    .slice(0, LINHAS_PARA_PROCURAR_CABECALHO)
    .findIndex((linha) =>
      linha.celulas.some((celula) => eCabecalhoDeQuantidade(celula) || eCabecalhoDeNome(celula)),
    );
}

function totalDeColunas(aba: AbaLida): number {
  return aba.linhas.reduce((maior, linha) => Math.max(maior, linha.celulas.length), 0);
}

/** Coluna com a maior nota, fora das já escolhidas. A nota recebe os valores da coluna. */
function melhorColuna(
  aba: AbaLida,
  linhas: readonly LinhaLida[],
  ignorar: readonly number[],
  nota: (valores: string[]) => number,
): number {
  let melhor = -1;
  let maiorNota = 0;
  for (let coluna = 0; coluna < totalDeColunas(aba); coluna++) {
    if (ignorar.includes(coluna)) continue;
    const valor = nota(linhas.map((linha) => (linha.celulas[coluna] ?? "").trim()));
    if (valor > maiorNota) {
      maiorNota = valor;
      melhor = coluna;
    }
  }
  return melhor;
}

/** Códigos diferentes entre si: uma coluna com o mesmo número repetido (ex.: preço de venda) não é código. */
const codigosDistintos = (valores: string[]) =>
  new Set(valores.filter((valor) => PARECE_CODIGO.test(valor))).size;

const celulasComTexto = (valores: string[]) =>
  valores.filter((valor) => /[A-Za-z]{3,}/.test(valor)).length;

export function sugerirColunas(aba: AbaLida): ColunasDaAba {
  const cabecalho = acharCabecalho(aba);
  const titulos = cabecalho >= 0 ? aba.linhas[cabecalho].celulas : [];
  const dados = aba.linhas.slice(cabecalho + 1);

  const quantidade = titulos.findIndex(eCabecalhoDeQuantidade);
  const codigoPeloTitulo = titulos.findIndex(eCabecalhoDeCodigo);
  const codigo =
    codigoPeloTitulo >= 0
      ? codigoPeloTitulo
      : melhorColuna(aba, dados, [quantidade], codigosDistintos);

  // O nome é procurado só nas linhas que têm código, para não pegar observações do rodapé.
  const linhasComCodigo =
    codigo >= 0 ? dados.filter((linha) => (linha.celulas[codigo] ?? "").trim() !== "") : dados;
  const nomePeloTitulo = titulos.findIndex(eCabecalhoDeNome);
  const nome =
    nomePeloTitulo >= 0
      ? nomePeloTitulo
      : melhorColuna(aba, linhasComCodigo, [quantidade, codigo], celulasComTexto);

  return { cabecalho, codigo, nome, quantidade };
}

/** Rótulo da coluna para o seletor: "C · PRODUTO". */
export function rotuloDaColuna(aba: AbaLida, cabecalho: number, coluna: number): string {
  let letras = "";
  for (let n = coluna + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letras = String.fromCharCode(65 + ((n - 1) % 26)) + letras;
  }
  const titulo = cabecalho >= 0 ? (aba.linhas[cabecalho].celulas[coluna] ?? "").trim() : "";
  const exemplo = (aba.linhas[cabecalho + 1]?.celulas[coluna] ?? "").trim();
  return titulo ? `${letras} · ${titulo}` : exemplo ? `${letras} · ex.: ${exemplo.slice(0, 24)}` : letras;
}

export function colunasDaAba(aba: AbaLida): number[] {
  return Array.from({ length: totalDeColunas(aba) }, (_, indice) => indice);
}

/** Código tem algum número e não tem espaço nem dois-pontos ("VOLUME: 67 m3", "BL" são rodapé). */
const pareceCodigoDeProduto = (valor: string) => /\d/.test(valor) && !/[\s:]/.test(valor);

/** Linhas com código preenchido, prontas para o backend conferir. */
export function linhasParaConferir(aba: AbaLida, colunas: ColunasDaAba): LinhaDaPlanilha[] {
  if (colunas.codigo < 0) return [];
  return aba.linhas
    .slice(colunas.cabecalho + 1)
    .map((linha) => ({
      linha: linha.numero,
      codigo: (linha.celulas[colunas.codigo] ?? "").trim(),
      nome: colunas.nome >= 0 ? (linha.celulas[colunas.nome] ?? "").trim() : "",
      quantidade: colunas.quantidade >= 0 ? lerNumero(linha.celulas[colunas.quantidade] ?? "") : null,
    }))
    .filter((linha) => pareceCodigoDeProduto(linha.codigo));
}

/** Número de container (4 letras + dígitos, ex.: EITU8206855), se aparecer no topo da aba. */
export function acharContainer(aba: AbaLida): string | null {
  for (const linha of aba.linhas.slice(0, LINHAS_PARA_PROCURAR_CABECALHO)) {
    for (const celula of linha.celulas) {
      const achado = celula.toUpperCase().match(/\b[A-Z]{4}\d{6,8}\b/);
      if (achado) return achado[0];
    }
  }
  return null;
}
