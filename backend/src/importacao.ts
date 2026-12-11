"use server";

// Etapa 9: recebimento de container a partir da planilha.
//
// A tela lê o arquivo e manda as linhas (código, nome, quantidade). Aqui o
// backend confere cada código no catálogo. Na conferência a pessoa pode
// corrigir código, nome, quantidade, família e marca de cada produto. Na
// confirmação, o backend confere tudo de novo, cria o que falta (categoria,
// família e variante), grava no catálogo o que foi alterado e lança a entrada
// de cada código pelo `registrarMovimentacao`, a única operação que mexe no
// saldo. A referência (ex.: número do container) vai na justificativa e impede
// lançar o mesmo código duas vezes para o mesmo recebimento.

import { criarCategoria, criarFamilia, criarVariante, editarVariante } from "./catalogo";
import { registrarMovimentacao } from "./movimentacoes";
import { falha, sucesso, type Resultado } from "./resultado";
import { banco } from "./servidor/banco";
import { ATRIBUTOS_PADRAO, CATEGORIA_FALLBACK, classificarProduto } from "./servidor/classificacao";
import {
  agruparLinhas,
  justificativaDaImportacao,
  MAXIMO_DE_LINHAS,
  normalizarCodigoDaPlanilha,
  TAMANHO_MAXIMO_DO_NOME,
  validarReferencia,
  type CodigoAgrupado,
} from "./servidor/importacao-regras";
import { exigirOperacao } from "./servidor/perfil";
import type {
  DadosDaImportacao,
  ItemDaImportacao,
  ItemParaGravar,
  LinhaDaPlanilha,
  ResultadoDaImportacao,
  Variante,
} from "./tipos";

const TAMANHO_DA_CONSULTA = 200;
const LANCAMENTOS_EM_PARALELO = 5;
const COLUNAS_DA_VARIANTE =
  "id, familia_id, codigo, nome, marca, atributos, preco, imagem_url, estoque_minimo, monitorar, ativo";

interface FamiliaDoCatalogo {
  id: string;
  nome: string;
  categoria: string;
}

interface Catalogo {
  variantes: Map<string, Variante>;
  familiasPorId: Map<string, FamiliaDoCatalogo>;
  familiasPorNome: Map<string, FamiliaDoCatalogo>;
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor : "";
}

function textoOuNulo(valor: string | null | undefined): string | null {
  const limpo = valor?.replace(/\s+/g, " ").trim() ?? "";
  return limpo || null;
}

function emPedacos<T>(itens: readonly T[], tamanho: number): T[][] {
  const pedacos: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) pedacos.push(itens.slice(i, i + tamanho));
  return pedacos;
}

/** Roda `tarefa` em todos os itens, poucos de cada vez, e devolve os resultados na mesma ordem. */
async function emParalelo<T, R>(
  itens: readonly T[],
  limite: number,
  tarefa: (item: T) => Promise<R>,
): Promise<R[]> {
  const resultados: R[] = [];
  for (const pedaco of emPedacos(itens, limite)) {
    resultados.push(...(await Promise.all(pedaco.map(tarefa))));
  }
  return resultados;
}

function mapearVariante(linha: Record<string, unknown>): Variante {
  return {
    id: texto(linha.id),
    familia_id: texto(linha.familia_id),
    codigo: texto(linha.codigo),
    nome: texto(linha.nome),
    marca: typeof linha.marca === "string" ? linha.marca : null,
    atributos:
      linha.atributos && typeof linha.atributos === "object"
        ? (linha.atributos as Record<string, string | number>)
        : {},
    preco: linha.preco == null ? null : Number(linha.preco),
    imagem_url: typeof linha.imagem_url === "string" ? linha.imagem_url : null,
    estoque_minimo: linha.estoque_minimo == null ? null : Number(linha.estoque_minimo),
    monitorar: Boolean(linha.monitorar),
    ativo: Boolean(linha.ativo),
  };
}

async function lerCatalogo(codigos: readonly string[]): Promise<Catalogo | null> {
  const variantes = new Map<string, Variante>();
  for (const pedaco of emPedacos(codigos, TAMANHO_DA_CONSULTA)) {
    const { data, error } = await banco()
      .from("variantes")
      .select(COLUNAS_DA_VARIANTE)
      .in("codigo", pedaco);
    if (error) {
      console.error("[importacao] Falha ao ler as variantes:", error.message);
      return null;
    }
    for (const linha of data ?? []) {
      const variante = mapearVariante(linha as Record<string, unknown>);
      variantes.set(variante.codigo.toUpperCase(), variante);
    }
  }

  const [{ data: familias, error: erroFamilias }, { data: categorias, error: erroCategorias }] =
    await Promise.all([
      banco().from("familias").select("id, nome, categoria_id"),
      banco().from("categorias").select("id, nome"),
    ]);
  if (erroFamilias || erroCategorias) {
    console.error(
      "[importacao] Falha ao ler famílias e categorias:",
      erroFamilias?.message ?? erroCategorias?.message,
    );
    return null;
  }

  const nomeDaCategoria = new Map((categorias ?? []).map((c) => [texto(c.id), texto(c.nome)]));
  const lista = (familias ?? []).map((f) => ({
    id: texto(f.id),
    nome: texto(f.nome),
    categoria: nomeDaCategoria.get(texto(f.categoria_id)) ?? "",
  }));
  return {
    variantes,
    familiasPorId: new Map(lista.map((f) => [f.id, f])),
    familiasPorNome: new Map(lista.map((f) => [f.nome, f])),
  };
}

function conferirCodigo(agrupado: CodigoAgrupado, catalogo: Catalogo): ItemDaImportacao {
  const variante = catalogo.variantes.get(agrupado.codigo);
  const base = {
    codigo: agrupado.codigo,
    quantidade: agrupado.quantidade,
    linhas: agrupado.linhas,
    avisos: [...agrupado.avisos],
  };

  if (variante) {
    const familia = catalogo.familiasPorId.get(variante.familia_id);
    const problema =
      agrupado.problema ??
      (variante.ativo ? null : "O produto está desativado no catálogo. Ative-o antes de dar entrada.");
    return {
      ...base,
      nome: variante.nome,
      situacao: problema ? "problema" : "existente",
      variante_id: variante.id,
      categoria: familia?.categoria ?? null,
      familia: familia?.nome ?? null,
      familia_id: variante.familia_id,
      marca: variante.marca ?? null,
      catalogo: { nome: variante.nome, marca: variante.marca ?? null, familia_id: variante.familia_id },
      problema,
    };
  }

  const classe = agrupado.nome ? classificarProduto(agrupado.nome) : null;
  const familiaExistente = classe ? catalogo.familiasPorNome.get(classe.familia) : undefined;
  const problema =
    agrupado.problema ??
    (agrupado.nome ? null : "Produto novo sem nome na planilha. Preencha o nome para ele ser criado.");
  const avisos =
    classe?.categoria === CATEGORIA_FALLBACK
      ? [...base.avisos, "Não deu para classificar pelo nome: entra em Diversos. Escolha a família, se souber."]
      : base.avisos;

  return {
    ...base,
    avisos,
    nome: agrupado.nome,
    situacao: problema ? "problema" : "novo",
    variante_id: null,
    categoria: familiaExistente?.categoria ?? classe?.categoria ?? null,
    familia: familiaExistente?.nome ?? classe?.familia ?? null,
    familia_id: familiaExistente?.id ?? null,
    marca: classe?.marca ?? null,
    catalogo: null,
    problema,
  };
}

async function conferir(
  linhas: readonly LinhaDaPlanilha[],
): Promise<Resultado<{ itens: ItemDaImportacao[]; catalogo: Catalogo }>> {
  if (!Array.isArray(linhas) || linhas.length === 0) {
    return falha("A planilha não tem nenhuma linha com código.");
  }
  if (linhas.length > MAXIMO_DE_LINHAS) {
    return falha(`A planilha tem mais de ${MAXIMO_DE_LINHAS} linhas. Divida o arquivo.`);
  }

  const agrupados = agruparLinhas(linhas);
  if (agrupados.length === 0) return falha("A planilha não tem nenhuma linha com código.");

  const catalogo = await lerCatalogo(agrupados.map((item) => item.codigo));
  if (!catalogo) return falha("Não foi possível conferir os produtos no catálogo.");

  return sucesso({ itens: agrupados.map((item) => conferirCodigo(item, catalogo)), catalogo });
}

/**
 * Confere linhas sem gravar nada: o que já existe, o que será criado e o que
 * tem problema. A tela também chama esta função para conferir de novo um
 * produto que a pessoa editou.
 */
export async function prepararImportacao(
  linhas: LinhaDaPlanilha[],
): Promise<Resultado<ItemDaImportacao[]>> {
  const autor = await exigirOperacao();
  if (!autor.ok) return autor;

  const conferencia = await conferir(linhas);
  return conferencia.ok ? sucesso(conferencia.dados.itens) : conferencia;
}

/** Acha (ou cria) a categoria e a família sugeridas para os produtos novos sem família escolhida. */
async function garantirFamiliasSugeridas(
  novos: readonly ItemDaImportacao[],
  catalogo: Catalogo,
): Promise<Resultado<Map<string, string>>> {
  const idDaFamilia = new Map([...catalogo.familiasPorNome.values()].map((f) => [f.nome, f.id]));
  const faltando = new Map<string, string>();
  for (const item of novos) {
    if (item.familia && item.categoria && !idDaFamilia.has(item.familia)) {
      faltando.set(item.familia, item.categoria);
    }
  }
  if (faltando.size === 0) return sucesso(idDaFamilia);

  const nomesDeCategoria = [...new Set(faltando.values())];
  const { data: categorias, error } = await banco()
    .from("categorias")
    .select("id, nome")
    .in("nome", nomesDeCategoria);
  if (error) {
    console.error("[importacao] Falha ao ler as categorias:", error.message);
    return falha("Não foi possível conferir as categorias.");
  }
  const idDaCategoria = new Map((categorias ?? []).map((c) => [texto(c.nome), texto(c.id)]));

  for (const nome of nomesDeCategoria.filter((nome) => !idDaCategoria.has(nome))) {
    const criada = await criarCategoria({
      nome,
      limiar_padrao: 0,
      atributos: ATRIBUTOS_PADRAO.map((atributo) => ({ ...atributo })),
    });
    if (!criada.ok) return falha(`Não foi possível criar a categoria ${nome}: ${criada.erro}`);
    idDaCategoria.set(nome, criada.dados.id);
  }

  for (const [nome, categoria] of faltando) {
    const categoriaId = idDaCategoria.get(categoria);
    if (!categoriaId) return falha(`Não foi possível achar a categoria da família ${nome}.`);
    const criada = await criarFamilia({ categoria_id: categoriaId, nome, ativo: true });
    if (!criada.ok) return falha(`Não foi possível criar a família ${nome}: ${criada.erro}`);
    idDaFamilia.set(nome, criada.dados.id);
  }

  return sucesso(idDaFamilia);
}

async function codigosJaLancados(
  varianteIds: readonly string[],
  justificativa: string,
): Promise<Set<string> | null> {
  const lancados = new Set<string>();
  for (const pedaco of emPedacos(varianteIds, TAMANHO_DA_CONSULTA)) {
    const { data, error } = await banco()
      .from("movimentacoes")
      .select("variante_id")
      .eq("tipo", "entrada")
      .eq("justificativa", justificativa)
      .in("variante_id", pedaco);
    if (error) {
      console.error("[importacao] Falha ao ler as entradas anteriores:", error.message);
      return null;
    }
    for (const linha of data ?? []) lancados.add(texto(linha.variante_id));
  }
  return lancados;
}

function validarItens(itens: readonly ItemParaGravar[]): string | null {
  if (!Array.isArray(itens) || itens.length === 0) return "Nenhum produto para dar entrada.";
  if (itens.length > MAXIMO_DE_LINHAS) return `São mais de ${MAXIMO_DE_LINHAS} produtos. Divida o recebimento.`;

  const vistos = new Set<string>();
  for (const item of itens) {
    const codigo = normalizarCodigoDaPlanilha(String(item.codigo ?? ""));
    if (!codigo) return "Há um produto sem código.";
    if (vistos.has(codigo)) return `O código ${codigo} aparece duas vezes. Junte as quantidades em um só.`;
    vistos.add(codigo);
    if ((item.nome ?? "").trim().length > TAMANHO_MAXIMO_DO_NOME) {
      return `O nome do produto ${codigo} passa de ${TAMANHO_MAXIMO_DO_NOME} caracteres.`;
    }
  }
  return null;
}

type Lancamento =
  | { tipo: "lancado"; quantidade: number; criado: boolean; alterado: boolean }
  | { tipo: "ja_lancado"; alterado: boolean }
  | { tipo: "falha"; codigo: string; erro: string };

interface Preparo {
  item: ItemDaImportacao;
  pedido: ItemParaGravar;
  variante: Variante | undefined;
}

/** Grava no catálogo o que a pessoa mudou em um produto que já existia. Devolve se mudou algo. */
async function aplicarAlteracoes(
  variante: Variante,
  nome: string,
  marca: string | null,
  familiaId: string,
): Promise<Resultado<boolean>> {
  const mudou =
    nome !== variante.nome || marca !== (variante.marca ?? null) || familiaId !== variante.familia_id;
  if (!mudou) return sucesso(false);

  const { id, ...dados } = variante;
  const editada = await editarVariante(id, { ...dados, nome, marca, familia_id: familiaId });
  return editada.ok ? sucesso(true) : falha(editada.erro);
}

/**
 * Confirma o recebimento com os produtos como a pessoa deixou na conferência:
 * cria os novos, grava no catálogo nome, marca e família alterados dos que já
 * existiam e lança a entrada de cada código no local escolhido. Produtos com
 * problema ficam de fora. Rodar de novo com a mesma referência só lança o que
 * ainda não entrou.
 */
export async function gravarImportacao(
  entrada: DadosDaImportacao,
): Promise<Resultado<ResultadoDaImportacao>> {
  const autor = await exigirOperacao();
  if (!autor.ok) return autor;

  const erroReferencia = validarReferencia(entrada.referencia ?? "");
  if (erroReferencia) return falha(erroReferencia);
  if (!entrada.local_destino_id) return falha("Escolha o local onde a mercadoria vai entrar.");
  const erroItens = validarItens(entrada.itens);
  if (erroItens) return falha(erroItens);

  const { data: local, error: erroLocal } = await banco()
    .from("locais")
    .select("id, ativo")
    .eq("id", entrada.local_destino_id)
    .maybeSingle();
  if (erroLocal) {
    console.error("[importacao] Falha ao ler o local:", erroLocal.message);
    return falha("Não foi possível conferir o local de destino.");
  }
  if (!local) return falha("O local de destino não existe.");
  if (!local.ativo) return falha("O local de destino está desativado.");

  const pedidos = entrada.itens.map((item) => ({
    ...item,
    codigo: normalizarCodigoDaPlanilha(String(item.codigo)),
    nome: textoOuNulo(item.nome) ?? "",
    marca: textoOuNulo(item.marca),
  }));
  const conferencia = await conferir(
    pedidos.map((item, indice) => ({
      linha: indice + 1,
      codigo: item.codigo,
      nome: item.nome,
      quantidade: item.quantidade,
    })),
  );
  if (!conferencia.ok) return conferencia;
  const { itens, catalogo } = conferencia.dados;

  const pedidoPorCodigo = new Map(pedidos.map((item) => [item.codigo, item]));
  const familiaInvalida = pedidos.find(
    (item) => item.familia_id && !catalogo.familiasPorId.has(item.familia_id),
  );
  if (familiaInvalida) return falha(`A família escolhida para ${familiaInvalida.codigo} não existe.`);

  const validos: Preparo[] = itens
    .filter((item) => item.situacao !== "problema")
    .map((item) => ({
      item,
      pedido: pedidoPorCodigo.get(item.codigo)!,
      variante: catalogo.variantes.get(item.codigo),
    }));
  const ignorados = itens.length - validos.length;
  if (validos.length === 0) return falha("Nenhum produto pode entrar: todos têm problema.");

  const novosSemFamilia = validos
    .filter(({ item, pedido }) => item.situacao === "novo" && !pedido.familia_id)
    .map(({ item }) => item);
  const familias = await garantirFamiliasSugeridas(novosSemFamilia, catalogo);
  if (!familias.ok) return familias;

  const justificativa = justificativaDaImportacao(entrada.referencia);
  const existentes = validos.flatMap(({ variante }) => (variante ? [variante.id] : []));
  const jaLancados = await codigosJaLancados(existentes, justificativa);
  if (!jaLancados) return falha("Não foi possível conferir se este recebimento já foi lançado.");

  async function lancar({ item, pedido, variante }: Preparo): Promise<Lancamento> {
    const familiaId =
      pedido.familia_id ??
      variante?.familia_id ??
      (familias.ok ? familias.dados.get(item.familia ?? "") : undefined);
    if (!familiaId) return { tipo: "falha", codigo: item.codigo, erro: "Família não encontrada." };

    let varianteId: string;
    let alterado = false;
    if (variante) {
      const nome = pedido.nome || variante.nome;
      const alteracao = await aplicarAlteracoes(variante, nome, pedido.marca, familiaId);
      if (!alteracao.ok) return { tipo: "falha", codigo: item.codigo, erro: alteracao.erro };
      alterado = alteracao.dados;
      if (jaLancados?.has(variante.id)) return { tipo: "ja_lancado", alterado };
      varianteId = variante.id;
    } else {
      const classe = classificarProduto(pedido.nome);
      const criada = await criarVariante({
        familia_id: familiaId,
        codigo: item.codigo,
        nome: pedido.nome,
        marca: pedido.marca,
        atributos: classe.atributos,
        preco: null,
        imagem_url: null,
        estoque_minimo: null,
        monitorar: true,
        ativo: true,
      });
      if (!criada.ok) return { tipo: "falha", codigo: item.codigo, erro: criada.erro };
      varianteId = criada.dados.id;
    }

    const movimento = await registrarMovimentacao({
      variante_id: varianteId,
      tipo: "entrada",
      quantidade: item.quantidade,
      local_origem_id: null,
      local_destino_id: entrada.local_destino_id,
      justificativa,
    });
    if (!movimento.ok) return { tipo: "falha", codigo: item.codigo, erro: movimento.erro };

    return { tipo: "lancado", quantidade: item.quantidade, criado: !variante, alterado };
  }

  const lancamentos = await emParalelo(validos, LANCAMENTOS_EM_PARALELO, lancar);

  const inicial: ResultadoDaImportacao = {
    produtos_criados: 0,
    produtos_alterados: 0,
    entradas: 0,
    unidades: 0,
    ja_lancados: 0,
    ignorados,
    falhas: [],
  };
  return sucesso(
    lancamentos.reduce<ResultadoDaImportacao>((total, lancamento) => {
      if (lancamento.tipo === "falha") {
        return { ...total, falhas: [...total.falhas, { codigo: lancamento.codigo, erro: lancamento.erro }] };
      }
      const alterados = total.produtos_alterados + (lancamento.alterado ? 1 : 0);
      if (lancamento.tipo === "ja_lancado") {
        return { ...total, produtos_alterados: alterados, ja_lancados: total.ja_lancados + 1 };
      }
      return {
        ...total,
        produtos_alterados: alterados,
        produtos_criados: total.produtos_criados + (lancamento.criado ? 1 : 0),
        entradas: total.entradas + 1,
        unidades: total.unidades + lancamento.quantidade,
      };
    }, inicial),
  );
}
