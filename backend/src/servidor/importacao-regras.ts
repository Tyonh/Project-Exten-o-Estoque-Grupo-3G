// Regras puras da importação do container (sem banco), para serem testadas
// sozinhas. Quem consulta o catálogo e grava é `importacao.ts`.
//
// A planilha do container traz código, nome e quantidade. O mesmo código pode
// aparecer em mais de uma linha: as quantidades são somadas e a tela avisa.

import type { LinhaDaPlanilha } from "../tipos";

export const MAXIMO_DE_LINHAS = 3000;
export const TAMANHO_MAXIMO_DA_REFERENCIA = 120;
export const TAMANHO_MAXIMO_DO_NOME = 200;

export interface CodigoAgrupado {
  codigo: string;
  /** Primeiro nome não vazio que a planilha trouxe para o código. */
  nome: string;
  quantidade: number;
  linhas: number[];
  avisos: string[];
  problema: string | null;
}

export function normalizarCodigoDaPlanilha(bruto: string): string {
  // Planilhas do Excel às vezes guardam o código como número: "51064.0".
  // O catálogo legado também tem quebra de linha no meio do código (ver limparCodigo).
  return bruto.trim().replace(/^(\d+)\.0+$/, "$1").replace(/\s+/g, "").toUpperCase();
}

function nomeLimpo(bruto: string): string {
  return bruto.replace(/\s+/g, " ").trim();
}

function quantidadeValida(quantidade: number | null): quantidade is number {
  return quantidade != null && Number.isInteger(quantidade) && quantidade > 0;
}

/** Junta as linhas pelo código, soma as quantidades e aponta o que está errado. */
export function agruparLinhas(linhas: readonly LinhaDaPlanilha[]): CodigoAgrupado[] {
  const porCodigo = new Map<string, LinhaDaPlanilha[]>();
  for (const linha of linhas) {
    const codigo = normalizarCodigoDaPlanilha(linha.codigo);
    if (!codigo) continue;
    porCodigo.set(codigo, [...(porCodigo.get(codigo) ?? []), linha]);
  }

  return [...porCodigo.entries()].map(([codigo, doCodigo]) => {
    const numeros = doCodigo.map((linha) => linha.linha);
    const nome = doCodigo.map((linha) => nomeLimpo(linha.nome)).find(Boolean) ?? "";
    const invalidas = doCodigo.filter((linha) => !quantidadeValida(linha.quantidade));
    const quantidade = doCodigo.reduce(
      (total, linha) => total + (quantidadeValida(linha.quantidade) ? linha.quantidade : 0),
      0,
    );

    const avisos =
      doCodigo.length > 1
        ? [`O código aparece nas linhas ${numeros.join(", ")}: as quantidades foram somadas.`]
        : [];

    const problema =
      invalidas.length > 0
        ? `Quantidade vazia ou inválida na linha ${invalidas.map((l) => l.linha).join(", ")}. Use um número inteiro maior que zero.`
        : null;

    return { codigo, nome, quantidade, linhas: numeros, avisos, problema };
  });
}

/** Texto gravado na justificativa da entrada. Também serve para não lançar a mesma referência duas vezes. */
export function justificativaDaImportacao(referencia: string): string {
  return `Importação: ${referencia.replace(/\s+/g, " ").trim()}`;
}

export function validarReferencia(referencia: string): string | null {
  const limpa = referencia.trim();
  if (!limpa) return "Informe a referência do recebimento (ex.: número do container).";
  if (limpa.length > TAMANHO_MAXIMO_DA_REFERENCIA) {
    return `A referência pode ter no máximo ${TAMANHO_MAXIMO_DA_REFERENCIA} caracteres.`;
  }
  return null;
}
