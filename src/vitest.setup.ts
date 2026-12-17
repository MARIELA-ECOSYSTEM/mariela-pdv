/**
 * Fase 8.5 (E-09) — os tokens do PDV ficam em MEMÓRIA (e no cofre nativo, inexistente no jsdom), não mais no
 * `localStorage`. O `localStorage.clear()` dos testes deixou de zerar a sessão: cada teste começa como um processo
 * novo do app, sem sessão e com o cofre padrão (fora do Tauri = só memória).
 */
import { beforeEach } from "vitest";
import { _redefinirSessaoParaTestes } from "@/lib/pdv-token-storage";

beforeEach(() => {
  _redefinirSessaoParaTestes();
});
