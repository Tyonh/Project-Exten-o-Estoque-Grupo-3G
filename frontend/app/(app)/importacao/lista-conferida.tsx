"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import type { ItemDaImportacao, SituacaoDaImportacao } from "@estoque/backend/tipos";
import { Botao } from "@/components/ui/botao";
import { Etiqueta } from "@/components/ui/etiqueta";
import { formatarNumero } from "@/prototipo/formatos";
import { cn } from "@/lib/classes";
import { EditorDeItem, type EdicaoDoItem, type OpcaoDeFamilia } from "./editor-de-item";

type Filtro = "todos" | SituacaoDaImportacao | "fora";

const ROTULO: Record<SituacaoDaImportacao, string> = {
  existente: "Já no catálogo",
  novo: "Será criado",
  problema: "Com problema",
};

const TOM: Record<SituacaoDaImportacao, "sucesso" | "info" | "perigo"> = {
  existente: "sucesso",
  novo: "info",
  problema: "perigo",
};

/** Problemas primeiro, depois os novos, depois os que já existem. */
const ORDEM: Record<SituacaoDaImportacao, number> = { problema: 0, novo: 1, existente: 2 };

/** O que vai mudar no cadastro de um produto que já existe. */
function mudancasNoCatalogo(item: ItemDaImportacao): string[] {
  if (!item.catalogo) return [];
  const mudancas: string[] = [];
  if (item.nome !== item.catalogo.nome) mudancas.push(`nome (era “${item.catalogo.nome}”)`);
  if ((item.marca ?? null) !== item.catalogo.marca) mudancas.push("marca");
  if (item.familia_id !== item.catalogo.familia_id) mudancas.push("família");
  return mudancas;
}

interface ListaConferidaProps {
  itens: ItemDaImportacao[];
  excluidos: ReadonlySet<string>;
  familias: OpcaoDeFamilia[];
  onAlternarInclusao: (codigo: string) => void;
  /** Devolve a mensagem de erro, ou nulo quando deu certo. */
  onSalvar: (codigoOriginal: string, edicao: EdicaoDoItem) => Promise<string | null>;
}

/** Resultado da conferência: um cartão por código, filtrável, com edição antes da entrada. */
export function ListaConferida({
  itens,
  excluidos,
  familias,
  onAlternarInclusao,
  onSalvar,
}: ListaConferidaProps) {
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [editando, setEditando] = useState<string | null>(null);

  const dentro = itens.filter((item) => !excluidos.has(item.codigo));
  const contagem = (situacao: SituacaoDaImportacao) =>
    dentro.filter((item) => item.situacao === situacao).length;
  const filtros: Array<{ valor: Filtro; rotulo: string; total: number }> = [
    { valor: "todos", rotulo: "Todos", total: itens.length },
    { valor: "problema", rotulo: ROTULO.problema, total: contagem("problema") },
    { valor: "novo", rotulo: ROTULO.novo, total: contagem("novo") },
    { valor: "existente", rotulo: ROTULO.existente, total: contagem("existente") },
    { valor: "fora", rotulo: "Fora da entrada", total: itens.length - dentro.length },
  ];

  const visiveis = itens
    .filter((item) => {
      if (filtro === "todos") return true;
      if (filtro === "fora") return excluidos.has(item.codigo);
      return !excluidos.has(item.codigo) && item.situacao === filtro;
    })
    .sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || a.linhas[0] - b.linhas[0]);

  async function salvar(codigoOriginal: string, edicao: EdicaoDoItem): Promise<string | null> {
    const erro = await onSalvar(codigoOriginal, edicao);
    if (!erro) setEditando(null);
    return erro;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar pela situação">
        {filtros.map(({ valor, rotulo, total }) => (
          <button
            key={valor}
            type="button"
            aria-pressed={filtro === valor}
            onClick={() => setFiltro(valor)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors",
              filtro === valor
                ? "border-marca-400 bg-marca-50 text-marca-800"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
            )}
          >
            {rotulo}
            <span className="tabular text-slate-400">{total}</span>
          </button>
        ))}
      </div>

      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
        {visiveis.map((item) => {
          const fora = excluidos.has(item.codigo);
          const mudancas = mudancasNoCatalogo(item);
          return (
            <li key={item.codigo} className={cn("p-3", fora && "bg-slate-50")}>
              <div className={cn("flex flex-col gap-1.5 sm:flex-row sm:items-start", fora && "opacity-60")}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-semibold text-slate-900">{item.codigo}</span>
                    <Etiqueta tom={fora ? "neutro" : TOM[item.situacao]}>
                      {fora ? "Fora da entrada" : ROTULO[item.situacao]}
                    </Etiqueta>
                    <span className="text-xs text-slate-400">
                      {item.linhas.length > 1 ? "Linhas" : "Linha"} {item.linhas.join(", ")}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-sm text-slate-700">
                    {item.nome || <span className="italic text-slate-400">Sem nome</span>}
                  </p>
                  {item.familia && (
                    <p className="text-xs text-slate-500">
                      {item.categoria} › {item.familia}
                      {item.situacao === "novo" && !item.familia_id && " (família nova)"}
                      {item.marca && ` · ${item.marca}`}
                    </p>
                  )}
                  {item.problema && (
                    <p className="mt-1 text-xs font-medium text-red-700">{item.problema}</p>
                  )}
                  {mudancas.length > 0 && (
                    <p className="mt-1 text-xs text-marca-700">
                      Vai atualizar no catálogo: {mudancas.join(", ")}.
                    </p>
                  )}
                  {item.avisos.map((aviso) => (
                    <p key={aviso} className="mt-1 text-xs text-amber-700">
                      {aviso}
                    </p>
                  ))}
                </div>
                <div className="shrink-0 text-left sm:text-right">
                  <p className="tabular font-display text-lg font-bold text-slate-900">
                    {formatarNumero(item.quantidade)}
                  </p>
                  <p className="text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-slate-400">
                    unidades
                  </p>
                </div>
              </div>

              {editando === item.codigo ? (
                <EditorDeItem
                  item={item}
                  familias={familias}
                  onSalvar={(edicao) => salvar(item.codigo, edicao)}
                  onCancelar={() => setEditando(null)}
                />
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {!fora && (
                    <Botao
                      variante="secundario"
                      tamanho="sm"
                      icone={Pencil}
                      onClick={() => setEditando(item.codigo)}
                    >
                      Editar
                    </Botao>
                  )}
                  <Botao variante="fantasma" tamanho="sm" onClick={() => onAlternarInclusao(item.codigo)}>
                    {fora ? "Voltar para a entrada" : "Tirar da entrada"}
                  </Botao>
                </div>
              )}
            </li>
          );
        })}
        {visiveis.length === 0 && (
          <li className="p-4 text-center text-sm text-slate-500">Nenhum item nesta situação.</li>
        )}
      </ul>
    </div>
  );
}
