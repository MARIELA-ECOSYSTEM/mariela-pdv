/**
 * Fase 8.5 (E-09) — ciclo de vida dos tokens do PDV: memória + cofre nativo (transporte FALSO que imita o Rust;
 * nenhum comando real). "Reabrir o app" = processo novo (`_redefinirSessaoParaTestes`) sobre a MESMA credencial.
 * Tokens sintéticos.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { criarCofreSessao } from "./cofre-sessao";
import { criarTransporteFalso, type CredencialFalsa } from "./cofre-sessao.fake";
import {
  CHAVES_LEGADAS_DE_TOKEN,
  PdvTokenStorage,
  _redefinirSessaoParaTestes,
  prepararSessaoPdv,
} from "./pdv-token-storage";

const ACCESS = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ2ZW5kZWRvcmEifQ.YXNzaW5hdHVyYQ";
const REFRESH = "refresh_sintetico_0123456789abcdefghij";
const ACCESS_2 = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZW5vdmFkbyJ9.cmVub3ZhZG8";
const REFRESH_2 = "refresh_renovado_9876543210zyxwvutsr";
const SEGREDOS = [ACCESS, REFRESH, ACCESS_2, REFRESH_2];

let credencial: CredencialFalsa;

/** Abre o "app": processo novo, cofre novo sobre a mesma credencial do Windows. */
async function abrirApp() {
  const transporte = criarTransporteFalso(credencial);
  _redefinirSessaoParaTestes(criarCofreSessao(transporte));
  const estado = await prepararSessaoPdv();
  return { transporte, estado };
}

/** Nenhum token em nenhuma chave nem valor do localStorage/sessionStorage. */
function semTokensNoArmazenamentoDoNavegador() {
  for (const storage of [localStorage, sessionStorage]) {
    for (let i = 0; i < storage.length; i++) {
      const chave = storage.key(i) ?? "";
      const valor = storage.getItem(chave) ?? "";
      for (const segredo of SEGREDOS) {
        expect(chave).not.toContain(segredo);
        expect(valor).not.toContain(segredo);
      }
    }
  }
  for (const chave of CHAVES_LEGADAS_DE_TOKEN) expect(localStorage.getItem(chave)).toBeNull();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  credencial = { conteudo: null };
});

describe("PdvTokenStorage — ciclo de vida no cofre", () => {
  it("login → renovação → reabrir → logout → reabrir: a sessão sobrevive só até o logout", async () => {
    await abrirApp();
    expect(PdvTokenStorage.getAccessToken()).toBeNull();

    // Login: memória na hora, cofre confirmado.
    expect(await PdvTokenStorage.setTokens(ACCESS, REFRESH)).toBe("ok");
    expect(JSON.parse(credencial.conteudo ?? "null")).toEqual({
      v: 1,
      accessToken: ACCESS,
      refreshToken: REFRESH,
    });
    semTokensNoArmazenamentoDoNavegador();

    // Renovação (refresh rotativo): o par novo substitui o antigo no cofre.
    expect(await PdvTokenStorage.setTokens(ACCESS_2, REFRESH_2)).toBe("ok");
    expect(JSON.parse(credencial.conteudo ?? "null").refreshToken).toBe(REFRESH_2);

    // Fechar e reabrir: o processo novo carrega o par VIGENTE do cofre.
    const reaberto = await abrirApp();
    expect(reaberto.estado).toBe("ok");
    expect(PdvTokenStorage.getAccessToken()).toBe(ACCESS_2);
    expect(PdvTokenStorage.getRefreshToken()).toBe(REFRESH_2);
    semTokensNoArmazenamentoDoNavegador();

    // Logout: memória e cofre limpos.
    expect(await PdvTokenStorage.clear()).toBe("ok");
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(credencial.conteudo).toBeNull();

    // Reabrir depois do logout: nenhuma sessão.
    await abrirApp();
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(PdvTokenStorage.getRefreshToken()).toBeNull();
  });

  it("renovação sem refresh token novo mantém o atual (como antes) e grava o par", async () => {
    await abrirApp();
    await PdvTokenStorage.setTokens(ACCESS, REFRESH);
    expect(await PdvTokenStorage.setTokens(ACCESS_2)).toBe("ok");
    expect(JSON.parse(credencial.conteudo ?? "null")).toEqual({
      v: 1,
      accessToken: ACCESS_2,
      refreshToken: REFRESH,
    });
  });

  it("só o access token (sem refresh): fica na memória e o cofre é LIMPO (nunca ressuscita sessão antiga)", async () => {
    credencial.conteudo = JSON.stringify({ v: 1, accessToken: ACCESS, refreshToken: REFRESH });
    await abrirApp();
    await PdvTokenStorage.clear();
    await PdvTokenStorage.setTokens(ACCESS_2);
    expect(PdvTokenStorage.getAccessToken()).toBe(ACCESS_2);
    expect(credencial.conteudo).toBeNull();
  });

  it("apaga os tokens LEGADOS do localStorage na abertura, sem copiá-los", async () => {
    localStorage.setItem("mariela-pdv.accessToken", ACCESS);
    localStorage.setItem("mariela-pdv.refreshToken", REFRESH);
    localStorage.setItem("mariela-pdv.vendedor", JSON.stringify({ nome: "Vendedora" }));
    await abrirApp();
    expect(PdvTokenStorage.getAccessToken()).toBeNull(); // não migra
    expect(credencial.conteudo).toBeNull();
    semTokensNoArmazenamentoDoNavegador();
    expect(localStorage.getItem("mariela-pdv.vendedor")).not.toBeNull(); // dado não sensível preservado
  });

  it("cofre indisponível: a sessão funciona nesta abertura, sem localStorage, e não sobrevive a reabrir", async () => {
    const { transporte } = await abrirApp();
    transporte.falharCom = "COFRE_INDISPONIVEL";
    expect(await PdvTokenStorage.setTokens(ACCESS, REFRESH)).toBe("falhou");
    expect(PdvTokenStorage.estadoCofre()).toBe("falhou");
    expect(PdvTokenStorage.getAccessToken()).toBe(ACCESS); // segue vendendo
    semTokensNoArmazenamentoDoNavegador(); // nenhuma alternativa insegura
    await abrirApp();
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
  });

  it("leitura do cofre indisponível na abertura: sem sessão, sem apagar a credencial", async () => {
    credencial.conteudo = JSON.stringify({ v: 1, accessToken: ACCESS, refreshToken: REFRESH });
    const transporte = criarTransporteFalso(credencial);
    transporte.falharCom = "COFRE_INDISPONIVEL";
    _redefinirSessaoParaTestes(criarCofreSessao(transporte));
    expect(await prepararSessaoPdv()).toBe("falhou");
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(credencial.conteudo).not.toBeNull(); // falha transitória não destrói a sessão gravada
  });

  it("credencial corrompida: ignorada (sem sessão), nada lançado", async () => {
    credencial.conteudo = "{corrompido";
    const { estado } = await abrirApp();
    expect(estado).toBe("falhou");
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
  });

  it("logout durante a leitura do cofre na abertura nunca ressuscita a sessão lida", async () => {
    credencial.conteudo = JSON.stringify({ v: 1, accessToken: ACCESS, refreshToken: REFRESH });
    _redefinirSessaoParaTestes(criarCofreSessao(criarTransporteFalso(credencial)));
    const preparacao = prepararSessaoPdv();
    const logout = PdvTokenStorage.clear(); // antes de a leitura terminar
    await preparacao;
    await logout;
    expect(PdvTokenStorage.getAccessToken()).toBeNull();
    expect(credencial.conteudo).toBeNull();
  });

  it("gravações em sequência rápida: o cofre termina com a ÚLTIMA", async () => {
    await abrirApp();
    void PdvTokenStorage.setTokens(ACCESS, REFRESH);
    void PdvTokenStorage.clear();
    const ultima = PdvTokenStorage.setTokens(ACCESS_2, REFRESH_2);
    expect(await ultima).toBe("ok");
    expect(JSON.parse(credencial.conteudo ?? "null").accessToken).toBe(ACCESS_2);
  });

  it("fora do Tauri (navegador/testes): só memória, estado sem_cofre", async () => {
    _redefinirSessaoParaTestes();
    expect(await prepararSessaoPdv()).toBe("sem_cofre");
    expect(await PdvTokenStorage.setTokens(ACCESS, REFRESH)).toBe("sem_cofre");
    expect(PdvTokenStorage.getAccessToken()).toBe(ACCESS);
    semTokensNoArmazenamentoDoNavegador();
  });
});
