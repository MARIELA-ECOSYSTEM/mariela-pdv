/**
 * Fase 8.5 (E-09) — cliente do cofre nativo da sessão do PDV. Transporte FALSO (nenhum comando real); tokens
 * sintéticos.
 */
import { describe, expect, it } from "vitest";
import {
  criarCofreSessao,
  serializarSessao,
  sessaoPdvV1Valida,
  type SessaoPdvV1,
  type TransporteCofre,
} from "./cofre-sessao";
import { criarTransporteFalso } from "./cofre-sessao.fake";

const SESSAO: SessaoPdvV1 = {
  v: 1,
  accessToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzaW50ZXRpY28ifQ.YXNzaW5hdHVyYQ",
  refreshToken: "refresh_sintetico_0123456789abcdefghij",
};
const RENOVADA: SessaoPdvV1 = {
  v: 1,
  accessToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZW5vdmFkbyJ9.cmVub3ZhZG8",
  refreshToken: "refresh_renovado_9876543210zyxwvutsr",
};

describe("cofre da sessão do PDV — formato v1", () => {
  it("aceita exatamente { v: 1, accessToken, refreshToken } e recusa o resto", () => {
    expect(sessaoPdvV1Valida(SESSAO)).toBe(true);
    expect(sessaoPdvV1Valida({ ...SESSAO, extra: 1 })).toBe(false);
    expect(sessaoPdvV1Valida({ ...SESSAO, v: 2 })).toBe(false);
    expect(sessaoPdvV1Valida({ ...SESSAO, refreshToken: "curto" })).toBe(false);
    expect(sessaoPdvV1Valida({ ...SESSAO, accessToken: "com espaço" })).toBe(false);
    // O formato do Backoffice (com expiresAt/pendencia) nunca vale como sessão do PDV.
    expect(sessaoPdvV1Valida({ ...SESSAO, expiresAt: 1, pendencia: null })).toBe(false);
    expect(serializarSessao(SESSAO)).toBe(
      `{"v":1,"accessToken":"${SESSAO.accessToken}","refreshToken":"${SESSAO.refreshToken}"}`,
    );
  });
});

describe("cofre da sessão do PDV — operações", () => {
  it("fora do Tauri: AMBIENTE_SEM_COFRE, sem invocar nada", async () => {
    const chamadas: string[] = [];
    const semTauri: TransporteCofre = {
      disponivel: () => false,
      invocar: async (c) => {
        chamadas.push(c);
        return null;
      },
    };
    const cofre = criarCofreSessao(semTauri);
    expect(await cofre.carregar()).toEqual({ ok: false, codigo: "AMBIENTE_SEM_COFRE" });
    expect(await cofre.gravar(SESSAO)).toEqual({ ok: false, codigo: "AMBIENTE_SEM_COFRE" });
    expect(await cofre.apagar()).toEqual({ ok: false, codigo: "AMBIENTE_SEM_COFRE" });
    expect(chamadas).toEqual([]);
  });

  it("gravar, ler, renovar e apagar com seq crescente", async () => {
    const t = criarTransporteFalso();
    const cofre = criarCofreSessao(t);
    expect(await cofre.carregar()).toEqual({ ok: true, valor: null });
    expect(await cofre.gravar(SESSAO)).toEqual({ ok: true, valor: undefined });
    expect(await cofre.carregar()).toEqual({ ok: true, valor: SESSAO });
    expect(await cofre.gravar(RENOVADA)).toEqual({ ok: true, valor: undefined });
    expect(await cofre.carregar()).toEqual({ ok: true, valor: RENOVADA });
    expect(await cofre.apagar()).toEqual({ ok: true, valor: undefined });
    expect(await cofre.carregar()).toEqual({ ok: true, valor: null });
    const seqs = t.chamadas.filter((c) => c.argumentos).map((c) => c.argumentos?.["seq"]);
    expect(seqs).toEqual([1, 2, 3]);
  });

  it("primeira escrita sem leitura prévia: lê o seq vigente antes de gravar", async () => {
    const t = criarTransporteFalso();
    const cofre = criarCofreSessao(t);
    expect((await cofre.gravar(SESSAO)).ok).toBe(true);
    expect(t.chamadas.map((c) => c.comando)).toEqual(["sessao_carregar", "sessao_gravar"]);
  });

  it("conteúdo inválido é recusado localmente, sem invocar", async () => {
    const t = criarTransporteFalso();
    const cofre = criarCofreSessao(t);
    const invalida = { ...SESSAO, refreshToken: "x" } as SessaoPdvV1;
    expect(await cofre.gravar(invalida)).toEqual({ ok: false, codigo: "FORMATO_INVALIDO" });
    expect(t.chamadas).toEqual([]);
  });

  it("falha do Windows vira COFRE_INDISPONIVEL; falha de IPC vira FALHA_DE_INVOCACAO; depois relê o seq", async () => {
    const t = criarTransporteFalso();
    const cofre = criarCofreSessao(t);
    await cofre.gravar(SESSAO);
    t.falharCom = "COFRE_INDISPONIVEL";
    expect(await cofre.gravar(RENOVADA)).toEqual({ ok: false, codigo: "COFRE_INDISPONIVEL" });
    t.falharCom = new Error("ipc caiu");
    expect(await cofre.apagar()).toEqual({ ok: false, codigo: "FALHA_DE_INVOCACAO" });
    t.falharCom = undefined;
    // O seq ficou incerto (o nativo consumiu 2 e 3): a próxima escrita relê antes e passa.
    t.chamadas.length = 0;
    expect(await cofre.gravar(RENOVADA)).toEqual({ ok: true, valor: undefined });
    expect(t.chamadas.map((c) => c.comando)).toEqual(["sessao_carregar", "sessao_gravar"]);
    expect(await cofre.carregar()).toEqual({ ok: true, valor: RENOVADA });
  });

  it("gravação obsoleta (outro processo avançou o seq) é reconhecida e a seguinte relê", async () => {
    const credencial = { conteudo: null };
    const t = criarTransporteFalso(credencial);
    const cofre = criarCofreSessao(t);
    await cofre.carregar(); // seq 0
    // Outro cliente no MESMO processo nativo avançou o seq (ex.: recarga da página).
    await criarCofreSessao(t).gravar(SESSAO);
    expect(await cofre.gravar(RENOVADA)).toEqual({ ok: false, codigo: "GRAVACAO_OBSOLETA" });
    expect(await cofre.gravar(RENOVADA)).toEqual({ ok: true, valor: undefined });
  });

  it("conteúdo corrompido no cofre: RESPOSTA_INVALIDA, nunca uma sessão", async () => {
    const t = criarTransporteFalso({ conteudo: "{nao e json" });
    expect(await criarCofreSessao(t).carregar()).toEqual({
      ok: false,
      codigo: "RESPOSTA_INVALIDA",
    });
    const t2 = criarTransporteFalso({ conteudo: JSON.stringify({ ...SESSAO, v: 9 }) });
    expect(await criarCofreSessao(t2).carregar()).toEqual({
      ok: false,
      codigo: "RESPOSTA_INVALIDA",
    });
  });

  it("os resultados de erro nunca carregam tokens", async () => {
    const t = criarTransporteFalso();
    const cofre = criarCofreSessao(t);
    const resultados: unknown[] = [];
    t.falharCom = new Error(`falha com ${SESSAO.refreshToken}`);
    resultados.push(await cofre.gravar(SESSAO));
    t.falharCom = "COFRE_INDISPONIVEL";
    resultados.push(await cofre.carregar());
    t.falharCom = undefined;
    resultados.push(await cofre.gravar({ ...SESSAO, accessToken: "x y" }));
    const texto = JSON.stringify(resultados);
    for (const segredo of [SESSAO.accessToken, SESSAO.refreshToken]) {
      expect(texto).not.toContain(segredo);
    }
  });
});
