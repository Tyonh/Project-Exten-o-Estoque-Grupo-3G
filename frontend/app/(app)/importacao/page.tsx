"use client";

import Link from "next/link";
import { useState, type ChangeEvent } from "react";
import { ArrowLeft, CircleCheck, FileSpreadsheet, ListChecks, Upload } from "lucide-react";
import { podeOperar } from "@estoque/backend/cargos";
import { gravarImportacao, prepararImportacao } from "@estoque/backend/importacao";
import type {
  ItemDaImportacao,
  ItemParaGravar,
  ResultadoDaImportacao,
} from "@estoque/backend/tipos";
import { Pagina } from "@/components/layout/pagina";
import { Alerta } from "@/components/ui/alerta";
import { Botao } from "@/components/ui/botao";
import { Campo } from "@/components/ui/campo";
import { Cartao } from "@/components/ui/cartao";
import { EstadoVazio } from "@/components/ui/estado-vazio";
import { Selecao } from "@/components/ui/selecao";
import { lerPlanilha, type AbaLida } from "@/lib/planilha";
import { usePrototipo } from "@/prototipo/contexto";
import { formatarNumero } from "@/prototipo/formatos";
import {
  acharContainer,
  colunasDaAba,
  linhasParaConferir,
  rotuloDaColuna,
  sugerirColunas,
  type ColunasDaAba,
} from "./colunas";
import type { EdicaoDoItem, OpcaoDeFamilia } from "./editor-de-item";
import { ListaConferida } from "./lista-conferida";

const TAMANHO_MAXIMO_DA_REFERENCIA = 120;

function referenciaSugerida(arquivo: string, aba: AbaLida): string {
  const container = acharContainer(aba);
  if (container) return `Container ${container}`;
  return `${arquivo.replace(/\.[^.]+$/, "")} — ${aba.nome}`.slice(0, TAMANHO_MAXIMO_DA_REFERENCIA);
}

function textoDoResultado(resultado: ResultadoDaImportacao): string {
  const partes = [
    `${formatarNumero(resultado.entradas)} entrada(s), ${formatarNumero(resultado.unidades)} unidade(s)`,
    `${formatarNumero(resultado.produtos_criados)} produto(s) criado(s)`,
  ];
  if (resultado.produtos_alterados > 0) {
    partes.push(`${formatarNumero(resultado.produtos_alterados)} produto(s) atualizado(s) no catálogo`);
  }
  if (resultado.ja_lancados > 0) {
    partes.push(`${formatarNumero(resultado.ja_lancados)} já tinham entrado com esta referência`);
  }
  if (resultado.ignorados > 0) {
    partes.push(`${formatarNumero(resultado.ignorados)} com problema ficaram de fora`);
  }
  return `${partes.join(" · ")}.`;
}

/** T9.2: recebimento do container — ler a planilha, conferir e dar entrada no estoque. */
export default function ImportacaoPage() {
  const { cargoVisualizado, dados, caminhoDoLocal, recarregarDados } = usePrototipo();

  const [nomeDoArquivo, setNomeDoArquivo] = useState("");
  const [abas, setAbas] = useState<AbaLida[]>([]);
  const [indiceDaAba, setIndiceDaAba] = useState(0);
  const [colunas, setColunas] = useState<ColunasDaAba | null>(null);
  const [referencia, setReferencia] = useState("");
  const [destinoId, setDestinoId] = useState("");
  const [itens, setItens] = useState<ItemDaImportacao[] | null>(null);
  const [excluidos, setExcluidos] = useState<ReadonlySet<string>>(new Set());
  const [resultado, setResultado] = useState<ResultadoDaImportacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const [gravando, setGravando] = useState(false);

  if (!podeOperar(cargoVisualizado)) {
    return (
      <Pagina titulo="Importação" descricao="Receber um container a partir da planilha.">
        <Alerta tom="atencao">
          Seu perfil consulta o estoque, mas não dá entrada em mercadoria. Peça a um gerente de
          estoque ou administrador para fazer o recebimento.
        </Alerta>
        <Link
          href="/"
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Voltar ao início
        </Link>
      </Pagina>
    );
  }

  const aba = abas[indiceDaAba];
  const linhas = aba && colunas ? linhasParaConferir(aba, colunas) : [];
  const locaisAtivos = dados.locais
    .filter((local) => local.ativo)
    .sort((a, b) => caminhoDoLocal(a.id).localeCompare(caminhoDoLocal(b.id)));

  const nomeDaCategoria = new Map(dados.categorias.map((c) => [c.id, c.nome]));
  const opcoesDeFamilia: OpcaoDeFamilia[] = dados.familias
    .map((f) => ({ id: f.id, rotulo: `${nomeDaCategoria.get(f.categoria_id) ?? "?"} › ${f.nome}` }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo));

  const naEntrada = (itens ?? []).filter((item) => !excluidos.has(item.codigo));
  const validos = naEntrada.filter((item) => item.situacao !== "problema");
  const novos = validos.filter((item) => item.situacao === "novo").length;
  const comProblema = naEntrada.length - validos.length;
  const fora = (itens?.length ?? 0) - naEntrada.length;
  const unidades = validos.reduce((total, item) => total + item.quantidade, 0);

  function limparConferencia() {
    setItens(null);
    setExcluidos(new Set());
    setResultado(null);
    setErro(null);
  }

  function escolherAba(indice: number, lidas: AbaLida[] = abas, arquivo = nomeDoArquivo) {
    setIndiceDaAba(indice);
    setColunas(sugerirColunas(lidas[indice]));
    setReferencia(referenciaSugerida(arquivo, lidas[indice]));
    limparConferencia();
  }

  async function escolherArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0];
    evento.target.value = "";
    if (!arquivo) return;

    limparConferencia();
    setLendo(true);
    try {
      const lidas = (await lerPlanilha(arquivo)).filter((item) => item.linhas.length > 0);
      if (lidas.length === 0) throw new Error("A planilha está vazia.");
      setNomeDoArquivo(arquivo.name);
      setAbas(lidas);
      escolherAba(0, lidas, arquivo.name);
    } catch (falha) {
      setAbas([]);
      setColunas(null);
      setErro(falha instanceof Error ? falha.message : "Não foi possível ler a planilha.");
    } finally {
      setLendo(false);
    }
  }

  function mudarColuna(campo: "codigo" | "nome" | "quantidade", valor: string) {
    if (!colunas) return;
    setColunas({ ...colunas, [campo]: Number(valor) });
    limparConferencia();
  }

  async function conferir() {
    limparConferencia();
    if (linhas.length === 0) {
      setErro("Nenhuma linha com código nesta aba. Confira a coluna de código.");
      return;
    }
    setConferindo(true);
    const resposta = await prepararImportacao(linhas);
    setConferindo(false);
    if (!resposta.ok) {
      setErro(resposta.erro);
      return;
    }
    setItens(resposta.dados);
  }

  function alternarInclusao(codigo: string) {
    const proximo = new Set(excluidos);
    if (proximo.has(codigo)) proximo.delete(codigo);
    else proximo.add(codigo);
    setExcluidos(proximo);
  }

  /** Confere de novo o produto editado e troca na lista. Devolve o erro, ou nulo. */
  async function salvarEdicao(codigoOriginal: string, edicao: EdicaoDoItem): Promise<string | null> {
    const atual = itens?.find((item) => item.codigo === codigoOriginal);
    if (!itens || !atual) return "O produto não está mais na lista.";
    const codigo = edicao.codigo.trim().toUpperCase();
    if (codigo !== codigoOriginal && itens.some((item) => item.codigo === codigo)) {
      return `O código ${codigo} já está na lista. Edite aquele produto ou tire este da entrada.`;
    }

    const nomeMudou = edicao.nome !== atual.nome;
    const resposta = await prepararImportacao([
      { linha: atual.linhas[0], codigo, nome: edicao.nome, quantidade: edicao.quantidade },
    ]);
    if (!resposta.ok) return resposta.erro;
    const [conferido] = resposta.dados;
    if (!conferido) return "Não foi possível conferir o produto.";

    // Nome, marca e família que a pessoa mexeu valem sobre o que veio do catálogo.
    const familiaEscolhida = edicao.familia_id !== (atual.familia_id ?? "") && edicao.familia_id
      ? dados.familias.find((f) => f.id === edicao.familia_id)
      : undefined;
    const marcaMudou = edicao.marca !== (atual.marca ?? "");
    const novo: ItemDaImportacao = {
      ...conferido,
      linhas: atual.linhas,
      nome: nomeMudou && edicao.nome ? edicao.nome : conferido.nome,
      marca: marcaMudou ? edicao.marca || null : conferido.marca,
      ...(familiaEscolhida && {
        familia_id: familiaEscolhida.id,
        familia: familiaEscolhida.nome,
        categoria: nomeDaCategoria.get(familiaEscolhida.categoria_id) ?? null,
      }),
    };
    setItens(itens.map((item) => (item.codigo === codigoOriginal ? novo : item)));
    return null;
  }

  async function confirmar() {
    setErro(null);
    if (!destinoId) {
      setErro("Escolha o local onde a mercadoria vai entrar.");
      return;
    }
    setGravando(true);
    const paraGravar: ItemParaGravar[] = validos.map((item) => ({
      codigo: item.codigo,
      nome: item.nome,
      quantidade: item.quantidade,
      familia_id: item.familia_id,
      marca: item.marca,
    }));
    const resposta = await gravarImportacao({
      referencia,
      local_destino_id: destinoId,
      itens: paraGravar,
    });
    setGravando(false);
    if (!resposta.ok) {
      setErro(resposta.erro);
      return;
    }
    setResultado(resposta.dados);
    setItens(null);
    setExcluidos(new Set());
    await recarregarDados();
  }

  const seletorDeColuna = (campo: "codigo" | "nome" | "quantidade", rotulo: string) =>
    aba &&
    colunas && (
      <Selecao
        rotulo={rotulo}
        value={String(colunas[campo])}
        onChange={(evento) => mudarColuna(campo, evento.target.value)}
      >
        <option value="-1">Não usar</option>
        {colunasDaAba(aba).map((coluna) => (
          <option key={coluna} value={coluna}>
            {rotuloDaColuna(aba, colunas.cabecalho, coluna)}
          </option>
        ))}
      </Selecao>
    );

  return (
    <Pagina
      sobretitulo="Etapa 9"
      titulo="Importação"
      descricao="Receber um container: ler a planilha, conferir os produtos e dar entrada no estoque."
    >
      <div className="space-y-4">
        {erro && <Alerta tom="erro">{erro}</Alerta>}
        {resultado && (
          <Alerta tom={resultado.falhas.length > 0 ? "atencao" : "sucesso"} titulo="Recebimento lançado">
            {textoDoResultado(resultado)}
            {resultado.falhas.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {resultado.falhas.map((falha) => (
                  <li key={falha.codigo}>
                    {falha.codigo}: {falha.erro}
                  </li>
                ))}
              </ul>
            )}
            {resultado.falhas.length > 0 && (
              <p className="mt-2">
                Corrija e confirme de novo com a mesma referência: o que já entrou não é lançado outra vez.
              </p>
            )}
          </Alerta>
        )}

        <Cartao
          titulo="1. Enviar a planilha"
          descricao="A planilha do container (.xlsx ou .csv) com código, produto e quantidade."
          icone={Upload}
        >
          <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-marca-100">
            <Upload className="size-4" aria-hidden />
            {lendo ? "Lendo a planilha…" : nomeDoArquivo ? "Trocar arquivo" : "Escolher arquivo"}
            <input
              type="file"
              accept=".xlsx,.csv,.txt"
              className="sr-only"
              onChange={escolherArquivo}
              disabled={lendo}
            />
          </label>
          {nomeDoArquivo && (
            <p className="mt-2 break-all text-xs text-slate-500">Arquivo: {nomeDoArquivo}</p>
          )}

          {aba && colunas && (
            <div className="mt-4 space-y-3">
              {abas.length > 1 && (
                <Selecao
                  rotulo="Aba da planilha"
                  value={String(indiceDaAba)}
                  onChange={(evento) => escolherAba(Number(evento.target.value))}
                  dica="Cada aba é lida separadamente. Escolha a do container que chegou."
                >
                  {abas.map((item, indice) => (
                    <option key={`${item.nome}-${indice}`} value={indice}>
                      {item.nome}
                    </option>
                  ))}
                </Selecao>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {seletorDeColuna("codigo", "Coluna do código")}
                {seletorDeColuna("nome", "Coluna do produto")}
                {seletorDeColuna("quantidade", "Coluna da quantidade")}
              </div>
              <p className="text-xs text-slate-500">
                {formatarNumero(linhas.length)} linha(s) com código nesta aba. As outras colunas
                (preços, impostos) não são usadas.
              </p>
              <Botao
                variante="secundario"
                icone={ListChecks}
                onClick={conferir}
                carregando={conferindo}
                disabled={linhas.length === 0}
              >
                Conferir produtos
              </Botao>
            </div>
          )}
        </Cartao>

        <Cartao
          titulo="2. Conferir"
          descricao="Confira e corrija cada produto antes da entrada: código, nome, quantidade, família e marca. O que já está no catálogo recebe a quantidade; o que não está é criado."
          icone={ListChecks}
        >
          {itens ? (
            <ListaConferida
              itens={itens}
              excluidos={excluidos}
              familias={opcoesDeFamilia}
              onAlternarInclusao={alternarInclusao}
              onSalvar={salvarEdicao}
            />
          ) : (
            <EstadoVazio
              icone={FileSpreadsheet}
              titulo="Nada para conferir"
              descricao="Envie a planilha e toque em Conferir produtos."
            />
          )}
        </Cartao>

        <Cartao
          titulo="3. Confirmar a entrada"
          descricao="Lança uma entrada por produto no local escolhido. Linhas com problema ficam de fora."
          icone={CircleCheck}
        >
          {itens && validos.length > 0 ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Selecao
                  rotulo="Local de destino"
                  value={destinoId}
                  onChange={(evento) => setDestinoId(evento.target.value)}
                  required
                >
                  <option value="">Selecione o local</option>
                  {locaisAtivos.map((local) => (
                    <option key={local.id} value={local.id}>
                      {caminhoDoLocal(local.id)} · {local.codigo}
                    </option>
                  ))}
                </Selecao>
                <Campo
                  rotulo="Referência do recebimento"
                  value={referencia}
                  maxLength={TAMANHO_MAXIMO_DA_REFERENCIA}
                  onChange={(evento) => setReferencia(evento.target.value)}
                  dica="Vai no histórico. A mesma referência não é lançada duas vezes."
                  required
                />
              </div>
              <p className="text-sm text-slate-700">
                Vão entrar <strong>{formatarNumero(unidades)}</strong> unidade(s) de{" "}
                <strong>{formatarNumero(validos.length)}</strong> produto(s)
                {novos > 0 && (
                  <>
                    , dos quais <strong>{formatarNumero(novos)}</strong> serão criados no catálogo
                  </>
                )}
                .
                {comProblema > 0 && ` ${formatarNumero(comProblema)} com problema ficam de fora.`}
                {fora > 0 && ` ${formatarNumero(fora)} tirado(s) da entrada.`}
              </p>
              <Botao onClick={confirmar} carregando={gravando} disabled={!destinoId || !referencia.trim()}>
                Confirmar entrada no estoque
              </Botao>
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              {itens
                ? "Nenhum produto pode entrar. Corrija os que têm problema ou volte algum para a entrada."
                : "Confira a planilha primeiro."}
            </p>
          )}
        </Cartao>
      </div>
    </Pagina>
  );
}
