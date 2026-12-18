// O Tauri é apenas a casca desktop do frontend React.
// Nenhuma lógica de negócio, banco de dados ou API vive aqui:
// os dados oficiais vêm da API remota configurada em VITE_API_URL.
//
// Fase 8.5 (E-09) — única exceção: os tokens da sessão ficam no Windows Credential Manager (`cofre.rs` + `sessao.rs`,
// porte do MARIELA Backoffice), expostos por três comandos restritos à janela `main` (`capabilities/sessao.json`).
//
// Fase 8.6 (item 14) — INSTÂNCIA ÚNICA (`instancia.rs`, porte do Backoffice): duas instâncias concorreriam pela mesma
// sessão no Credential Manager (gravações, refresh, logout) e pelo mesmo caixa.
mod cofre;
mod instancia;
mod sessao;

pub fn run() {
    // Instância única ANTES de janelas, estados e comandos. A guarda vive até o fim de `run` (o processo).
    let _instancia = match instancia::adquirir(instancia::NOME_MUTEX) {
        Ok(guarda) => guarda,
        Err(erro) => {
            instancia::avisar(erro);
            return;
        }
    };

    tauri::Builder::default()
        // G.5 — abre links `https://wa.me/` no app/navegador padrão (permissão
        // restrita em capabilities/default.json). Nada é enviado pelo PDV.
        .plugin(tauri_plugin_opener::init())
        .manage(sessao::ServicoSessao::nativo())
        .invoke_handler(tauri::generate_handler![
            sessao::sessao_carregar,
            sessao::sessao_gravar,
            sessao::sessao_apagar
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar a aplicação MARIELA PDV");
}
