import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CARGOS,
  eAdmin,
  eCargo,
  podeConsultar,
  podeOperar,
  type Cargo,
} from "../src/cargos.ts";
import { falha, sucesso, type Resultado } from "../src/resultado.ts";
import type { Perfil } from "../src/tipos.ts";

/**
 * Matriz canônica de permissões por cargo conforme docs/06-security/security-model.md.
 */
interface RegraDeAcesso {
  readonly consultarCatalogoELocais: boolean;
  readonly consultarSaldosEHistorico: boolean;
  readonly consultarDocumentos: boolean;
  readonly alterarEstoque: boolean;
  readonly gerenciarUsuarios: boolean;
}

const MATRIZ_ESPERADA: Record<Cargo, RegraDeAcesso> = {
  pendente: {
    consultarCatalogoELocais: false,
    consultarSaldosEHistorico: false,
    consultarDocumentos: false,
    alterarEstoque: false,
    gerenciarUsuarios: false,
  },
  estoquista: {
    consultarCatalogoELocais: true,
    consultarSaldosEHistorico: true,
    consultarDocumentos: true,
    alterarEstoque: false,
    gerenciarUsuarios: false,
  },
  gerente: {
    consultarCatalogoELocais: true,
    consultarSaldosEHistorico: true,
    consultarDocumentos: true,
    alterarEstoque: false,
    gerenciarUsuarios: false,
  },
  gerente_estoque: {
    consultarCatalogoELocais: true,
    consultarSaldosEHistorico: true,
    consultarDocumentos: true,
    alterarEstoque: true,
    gerenciarUsuarios: false,
  },
  admin: {
    consultarCatalogoELocais: true,
    consultarSaldosEHistorico: true,
    consultarDocumentos: true,
    alterarEstoque: true,
    gerenciarUsuarios: true,
  },
};

/**
 * Validador modular da camada de sessão e perfis.
 * Reproduz as regras de backend/src/servidor/perfil.ts sem acoplamento a cookies de HTTP.
 */
const validarExigirPerfil = (perfil: Perfil | null): Resultado<Perfil> => {
  if (!perfil) {
    return falha("Entre no sistema para continuar.");
  }
  if (perfil.senha_provisoria) {
    return falha("Troque a senha provisória antes de continuar.");
  }
  return sucesso(perfil);
};

const validarExigirConsulta = (perfil: Perfil | null): Resultado<Perfil> => {
  const resultado = validarExigirPerfil(perfil);
  if (!resultado.ok) return resultado;
  if (!podeConsultar(resultado.dados.cargo)) {
    return falha("Seu acesso ainda não foi liberado.");
  }
  return resultado;
};

const validarExigirOperacao = (perfil: Perfil | null): Resultado<Perfil> => {
  const resultado = validarExigirPerfil(perfil);
  if (!resultado.ok) return resultado;
  if (!podeOperar(resultado.dados.cargo)) {
    return falha("Seu perfil não tem permissão para alterar o estoque.");
  }
  return resultado;
};

const validarExigirAdmin = (perfil: Perfil | null): Resultado<Perfil> => {
  const resultado = validarExigirPerfil(perfil);
  if (!resultado.ok) return resultado;
  if (!eAdmin(resultado.dados.cargo)) {
    return falha("Só o administrador pode fazer isso.");
  }
  return resultado;
};

describe("segurança e isolamento de dados por cargo", () => {
  it("valida a lista fechada de cargos autorizados do sistema", () => {
    const cargosValidos: readonly Cargo[] = [
      "pendente",
      "estoquista",
      "gerente",
      "gerente_estoque",
      "admin",
    ];

    assert.equal(CARGOS.length, 5);
    cargosValidos.forEach((cargo) => {
      assert.ok(eCargo(cargo), `Cargo deve ser reconhecido: ${cargo}`);
    });

    assert.equal(eCargo("root"), false);
    assert.equal(eCargo("diretoria"), false);
    assert.equal(eCargo(""), false);
    assert.equal(eCargo(null), false);
    assert.equal(eCargo(undefined), false);
  });

  it("garante aderência estrita à matriz de segurança por perfil", () => {
    CARGOS.forEach((cargo) => {
      const regra = MATRIZ_ESPERADA[cargo];
      const podeLer = podeConsultar(cargo);
      const podeEscrever = podeOperar(cargo);
      const ehAdministrador = eAdmin(cargo);

      assert.equal(
        podeLer,
        regra.consultarCatalogoELocais,
        `Erro de permissão de consulta para cargo: ${cargo}`,
      );
      assert.equal(
        podeEscrever,
        regra.alterarEstoque,
        `Erro de permissão de operação para cargo: ${cargo}`,
      );
      assert.equal(
        ehAdministrador,
        regra.gerenciarUsuarios,
        `Erro de permissão administrativa para cargo: ${cargo}`,
      );
    });
  });

  it("bloqueia estritamente acesso a dados confidenciais de usuários para não-administradores", () => {
    const cargosNaoAdmin = CARGOS.filter((cargo) => cargo !== "admin");

    cargosNaoAdmin.forEach((cargo) => {
      const perfilMock: Perfil = {
        id: `usr-${cargo}`,
        nome: `Usuário ${cargo}`,
        email: `${cargo}@empresa.com`,
        cargo,
        senha_provisoria: false,
      };

      const resultado = validarExigirAdmin(perfilMock);
      assert.equal(resultado.ok, false);
      if (!resultado.ok) {
        assert.equal(resultado.erro, "Só o administrador pode fazer isso.");
      }
    });
  });

  it("impede que perfil pendente tenha acesso a qualquer visão de estoque ou catálogo", () => {
    const perfilPendente: Perfil = {
      id: "usr-pendente",
      nome: "Conta Inativa",
      email: "inativo@empresa.com",
      cargo: "pendente",
      senha_provisoria: false,
    };

    const consulta = validarExigirConsulta(perfilPendente);
    const operacao = validarExigirOperacao(perfilPendente);
    const administracao = validarExigirAdmin(perfilPendente);

    assert.equal(consulta.ok, false);
    assert.equal(operacao.ok, false);
    assert.equal(administracao.ok, false);

    if (!consulta.ok) {
      assert.equal(consulta.erro, "Seu acesso ainda não foi liberado.");
    }
  });

  it("bloqueia qualquer leitura ou operação enquanto a conta estiver com senha provisória", () => {
    const perfilAdminComSenhaProvisoria: Perfil = {
      id: "usr-admin-prov",
      nome: "Admin Novo",
      email: "admin.novo@empresa.com",
      cargo: "admin",
      senha_provisoria: true,
    };

    const consulta = validarExigirConsulta(perfilAdminComSenhaProvisoria);
    const operacao = validarExigirOperacao(perfilAdminComSenhaProvisoria);
    const admin = validarExigirAdmin(perfilAdminComSenhaProvisoria);

    assert.equal(consulta.ok, false);
    assert.equal(operacao.ok, false);
    assert.equal(admin.ok, false);

    if (!consulta.ok) {
      assert.equal(consulta.erro, "Troque a senha provisória antes de continuar.");
    }
  });

  it("bloqueia estoquista e gerente de operações de alteração de saldo, inventário e catálogo", () => {
    const cargosApenasConsulta: Cargo[] = ["estoquista", "gerente"];

    cargosApenasConsulta.forEach((cargo) => {
      const perfil: Perfil = {
        id: `usr-${cargo}`,
        nome: `Operador ${cargo}`,
        email: `${cargo}@empresa.com`,
        cargo,
        senha_provisoria: false,
      };

      const consulta = validarExigirConsulta(perfil);
      const operacao = validarExigirOperacao(perfil);

      assert.equal(consulta.ok, true, `${cargo} deve poder consultar`);
      assert.equal(operacao.ok, false, `${cargo} NÃO deve poder alterar estoque`);
      if (!operacao.ok) {
        assert.equal(
          operacao.erro,
          "Seu perfil não tem permissão para alterar o estoque.",
        );
      }
    });
  });

  it("rejeita chamadas anônimas sem sessão para qualquer operação protegida", () => {
    const consulta = validarExigirConsulta(null);
    const operacao = validarExigirOperacao(null);
    const admin = validarExigirAdmin(null);

    assert.equal(consulta.ok, false);
    assert.equal(operacao.ok, false);
    assert.equal(admin.ok, false);
    if (!consulta.ok) {
      assert.equal(consulta.erro, "Entre no sistema para continuar.");
    }
  });
});
