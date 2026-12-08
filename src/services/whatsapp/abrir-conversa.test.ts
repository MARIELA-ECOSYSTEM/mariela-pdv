/**
 * G.5 — abertura da conversa. O plugin do Tauri e o `window.open` são falsos:
 * nenhum link real é aberto e nenhuma requisição acontece.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), openUrl: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: tauri.isTauri }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: tauri.openUrl }));

import { abrirConversaWhatsapp, MENSAGEM_FALHA_WHATSAPP } from "./abrir-conversa";

const URL_OK = "https://wa.me/5511988124410?text=Ol%C3%A1";

let fetchSpy: ReturnType<typeof vi.spyOn>;
let openSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  tauri.isTauri.mockReset().mockReturnValue(false);
  tauri.openUrl.mockReset().mockResolvedValue(undefined);
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fetch proibido"));
  openSpy = vi.spyOn(window, "open").mockReturnValue(null);
});

afterEach(() => {
  // Nenhum caminho do serviço faz requisição.
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("abrirConversaWhatsapp", () => {
  it("recusa URL que não começa com https://wa.me/ — nada é aberto", async () => {
    for (const url of [
      "http://wa.me/5511988124410",
      "https://wa.me.exemplo.com/5511988124410",
      "https://api.whatsapp.com/send?phone=5511988124410",
      "javascript:alert(1)",
      " https://wa.me/5511988124410",
      "",
    ]) {
      await expect(abrirConversaWhatsapp(url), url).rejects.toThrow("Link de WhatsApp inválido.");
    }
    tauri.isTauri.mockReturnValue(true);
    await expect(abrirConversaWhatsapp("https://exemplo.com")).rejects.toThrow();
    expect(tauri.openUrl).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("no Tauri: openUrl uma única vez, com a URL exata; sem window.open", async () => {
    tauri.isTauri.mockReturnValue(true);
    await abrirConversaWhatsapp(URL_OK);
    expect(tauri.openUrl).toHaveBeenCalledTimes(1);
    expect(tauri.openUrl).toHaveBeenCalledWith(URL_OK);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("fora do Tauri: window.open em nova aba com noopener,noreferrer", async () => {
    await abrirConversaWhatsapp(URL_OK);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(URL_OK, "_blank", "noopener,noreferrer");
    expect(tauri.openUrl).not.toHaveBeenCalled();
  });

  it("falha do plugin é propagada com mensagem clara", async () => {
    tauri.isTauri.mockReturnValue(true);
    tauri.openUrl.mockRejectedValue(new Error("not allowed by scope"));
    await expect(abrirConversaWhatsapp(URL_OK)).rejects.toThrow(MENSAGEM_FALHA_WHATSAPP);
  });

  it("falha do window.open é propagada com mensagem clara", async () => {
    openSpy.mockImplementation(() => {
      throw new Error("bloqueado");
    });
    await expect(abrirConversaWhatsapp(URL_OK)).rejects.toThrow(MENSAGEM_FALHA_WHATSAPP);
  });
});
