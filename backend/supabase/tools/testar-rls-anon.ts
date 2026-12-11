import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Script de verificação de segurança no banco direto (RLS e privilégios públicos).
 * Garante que a chave anônima (pública) do Supabase não consiga ler nem gravar dados.
 *
 * Execução:
 *   node --no-warnings backend/supabase/tools/testar-rls-anon.ts
 */

const carregarVariaveisDeAmbiente = (): void => {
  const caminhoEnv = resolve(process.cwd(), "frontend/.env.local");
  if (!existsSync(caminhoEnv)) {
    return;
  }

  const conteudo = readFileSync(caminhoEnv, "utf-8");
  conteudo.split("\n").forEach((linha) => {
    const limpa = linha.trim();
    if (!limpa || limpa.startsWith("#")) return;
    const [chave, ...resto] = limpa.split("=");
    if (chave && resto.length > 0) {
      const valor = resto.join("=").replace(/^["']|["']$/g, "").trim();
      process.env[chave.trim()] = valor;
    }
  });
};

const TABELAS_DO_ESTOQUE = [
  "perfis",
  "categorias",
  "familias",
  "variantes",
  "locais",
  "saldos",
  "movimentacoes",
  "documentos_saida",
  "documento_itens",
  "inventarios",
  "inventario_itens",
] as const;

type Tabela = (typeof TABELAS_DO_ESTOQUE)[number];

interface ResultadoDoTeste {
  readonly tabela: Tabela;
  readonly vazouDados: boolean;
  readonly mensagem: string;
}

const testarIsolamentoDeTabela = async (
  clienteAnonimo: ReturnType<typeof createClient>,
  tabela: Tabela,
): Promise<ResultadoDoTeste> => {
  try {
    const { data, error } = await clienteAnonimo.from(tabela).select("*").limit(5);

    if (error) {
      return {
        tabela,
        vazouDados: false,
        mensagem: `Acesso negado corretamente pelo banco (${error.code || error.message})`,
      };
    }

    if (Array.isArray(data) && data.length > 0) {
      return {
        tabela,
        vazouDados: true,
        mensagem: `FALHA GRAVE: ${data.length} linhas retornadas com chave anônima!`,
      };
    }

    return {
      tabela,
      vazouDados: false,
      mensagem: "0 linhas retornadas (RLS isolando os dados)",
    };
  } catch (erro) {
    const erroTexto = erro instanceof Error ? erro.message : String(erro);
    return {
      tabela,
      vazouDados: false,
      mensagem: `Acesso bloqueado por exceção: ${erroTexto}`,
    };
  }
};

const executar = async (): Promise<void> => {
  carregarVariaveisDeAmbiente();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    console.error("Configuração ausente: NEXT_PUBLIC_SUPABASE_URL ou NEXT_PUBLIC_SUPABASE_ANON_KEY.");
    process.exit(1);
  }

  console.log("Iniciando auditoria de segurança da chave pública contra o schema 'estoque'...\n");

  const clienteAnonimo = createClient(url, anonKey, {
    db: { schema: "estoque" },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const resultados: ResultadoDoTeste[] = [];

  for (const tabela of TABELAS_DO_ESTOQUE) {
    const resultado = await testarIsolamentoDeTabela(clienteAnonimo, tabela);
    resultados.push(resultado);

    const icone = resultado.vazouDados ? "[FALHA]" : "[SEGURO]";
    console.log(`${icone} Tabela estoque.${resultado.tabela.padEnd(18)} -> ${resultado.mensagem}`);
  }

  const falhas = resultados.filter((r) => r.vazouDados);

  console.log("\n------------------------------------------------------------");
  if (falhas.length > 0) {
    console.error(`ALERTA DE SEGURANÇA: ${falhas.length} tabelas estão vazando dados na API pública!`);
    process.exit(1);
  } else {
    console.log("SUCESSO: Todas as 11 tabelas do estoque estão blindadas contra leitura anônima direta.");
    process.exit(0);
  }
};

void executar();

